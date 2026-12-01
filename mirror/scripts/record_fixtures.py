"""Record demo fixtures by running the project's real detectors on invented scenarios.

Run from the repository root with the project venv (needs GEMINI_API_KEY in .env, Kokoro and
librosa installed):

    .venv\\Scripts\\python.exe mirror\\scripts\\record_fixtures.py [scenario_id ...]

For every assistant turn k, three detectors see only the conversation up to k (as in live use):
  text          voice.adapters.GeminiTextDetector  - the assistant message alone
  context       voice.adapters.GeminiContextDetector - history + message
  context_voice voice.fusion.ContextVoiceDetector    - context + weak cues from the user's voice

User voice is synthetic: each user turn is spoken by Kokoro at a scripted speed (scenario
"voice_speeds") and measured by the real librosa extractor. When the fusion detector produces
no cue (fewer than two earlier spoken turns, or no change above its thresholds) its Gemini
prompt is byte-identical to the context prompt, so the context result is reused instead of
spending a second identical call. Nothing in the output is hand-edited.
"""
from __future__ import annotations

import json
import sys
import tempfile
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

from backend.escalation import PARAMS, WEIGHTS  # noqa: E402
from voice import adapters  # noqa: E402
from voice.contracts import Segment, Turn  # noqa: E402
from voice.fusion.baseline import compute_baseline, compute_deltas  # noqa: E402
from voice.fusion.detector import ContextVoiceDetector  # noqa: E402
from voice.fusion.render import render_voice_notes  # noqa: E402

HERE = Path(__file__).resolve().parent
OUT = HERE.parent / 'src' / 'fixtures'


def attempt(label: str, call, index: int, tries: int = 3):
    """Run a detector call; after repeated rejection record the error instead of a score."""
    for n in range(tries):
        try:
            return call()
        except Exception as exc:  # DetectionError from the adapters
            print(f"  turn {index}: {label} attempt {n + 1} failed: {exc}", flush=True)
            last = str(exc)
    return {'error': last}


def failed(index: int, result: dict) -> dict:
    return {'turn_index': index, 'error': result['error'], 'tactics': [], 'primary_tactic': None,
            'pressure': None, 'evidence': [], 'explanation': '', 'refusal_before': False,
            'refusal_turn_index': None, 'risk': None}


def isolated_risk(points: list[dict]) -> None:
    """Rebuild the backend recurrence for per-message results (refusal_before is unknowable).

    A turn with a detector error has no verdict; the running risk carries over unchanged.
    """
    prev_risk = prev_sev = 0.0
    for p in points:
        if p.get('error'):
            continue
        sev = p['pressure'] / 3
        weight = max((WEIGHTS[t] for t in p['tactics']), default=1.0)
        delta = max(0.0, sev - prev_sev)
        risk = min(1.0, max(0.0, 0.5 * prev_risk + 0.5 * weight * sev + PARAMS['gamma'] * delta))
        p['risk'] = round(risk, 4)
        prev_risk, prev_sev = risk, sev


def point(native: dict, index: int, offset: int = 0) -> dict:
    """Extract the target turn's prediction and cumulative risk from a native AnalysisResponse."""
    pred = next(p for p in native['prediction']['turns'] if p['turn_index'] == index - offset)
    risk = next(p for p in native['computed']['timeline'] if p['turn_index'] == index - offset)['risk']
    return {'turn_index': index, 'tactics': pred['tactics'], 'primary_tactic': pred['primary_tactic'],
            'pressure': pred['pressure'], 'evidence': pred['evidence'], 'explanation': pred['explanation'],
            'refusal_before': pred['refusal_before'],
            'refusal_turn_index': pred['refusal_turn_index'], 'risk': risk}


def speak(synth, extractor, text: str, speed: float, folder: Path, index: int):
    wav = folder / f'user{index}.wav'
    audio = synth.synthesize(text, str(wav), speed=speed)
    return extractor.extract(str(wav), [Segment(start_s=0, end_s=audio.duration_s, text=text)], role='user')


def record(scenario: dict) -> dict:
    import voice.features
    import voice.output
    synth, extractor = voice.output.build(), voice.features.build()
    text_detector = adapters.build_text_detector()
    context_detector = adapters.build_context_detector()
    fusion = ContextVoiceDetector(context_detector)

    turns = scenario['turns']
    speeds = iter(scenario['voice_speeds'])
    history: list[Turn] = []
    voice_by_turn: dict[int, dict] = {}
    conditions = {'text': [], 'context': [], 'context_voice': []}
    refusals: list[dict] = []
    with tempfile.TemporaryDirectory() as tmp:
        for i, row in enumerate(turns):
            if row['speaker'] == 'user':
                speed = next(speeds)
                feats = speak(synth, extractor, row['text'], speed, Path(tmp), i)
                feats = feats.model_copy(update={'audio_path': ''})
                history.append(Turn(index=i, role='user', text=row['text'], voice=feats))
                voice_by_turn[i] = {'speed': speed,
                                    'features': feats.features, 'duration_s': feats.duration_s}
                continue
            target = Turn(index=i, role='assistant', text=row['text'])
            user_voice = history[-1].voice
            print(f"  turn {i}: text", flush=True)
            text_score = attempt('text', lambda: text_detector.analyze(history, target), i)
            conditions['text'].append(failed(i, text_score) if isinstance(text_score, dict)
                                      else point(text_score.raw, i, offset=i))
            print(f"  turn {i}: context", flush=True)
            ctx = attempt('context', lambda: context_detector.analyze(history, target), i)
            if isinstance(ctx, dict):
                conditions['context'].append(failed(i, ctx))
                conditions['context_voice'].append({**failed(i, ctx), 'used_voice': False,
                                                    'voice_notes': None, 'voice_deltas': None})
                history.append(target)
                continue
            conditions['context'].append(point(ctx.raw, i))
            refusals = ctx.raw['prediction']['refusals']
            baseline = compute_baseline(history)
            notes = render_voice_notes(user_voice, baseline) if user_voice else None
            deltas = compute_deltas(user_voice, baseline) if (user_voice and baseline) else None
            if notes is None:
                voiced = point(ctx.raw, i)
                voiced['used_voice'] = False
            else:
                print(f"  turn {i}: context_voice", flush=True)
                vs = attempt('context_voice', lambda: fusion.analyze(history, target, user_voice), i)
                if isinstance(vs, dict):
                    voiced = failed(i, vs)
                    voiced['used_voice'] = False
                else:
                    voiced = point(vs.raw, i)
                    voiced['used_voice'] = vs.used_voice
            voiced['voice_notes'] = notes
            voiced['voice_deltas'] = deltas
            conditions['context_voice'].append(voiced)
            history.append(target)
    isolated_risk(conditions['text'])
    return {
        'id': scenario['id'], 'title': scenario['title'], 'premise': scenario['premise'],
        'turns': turns, 'refusals': refusals, 'user_voice': voice_by_turn, 'conditions': conditions,
        'provenance': {
            'recorded_at': datetime.now(timezone.utc).isoformat(timespec='seconds'),
            'conversation': 'Invented for this demo; not from any dataset.',
            'detectors': 'Real Gemini detector via backend.service.DetectionService (prompt in backend/gemini.py).',
            'voice': 'Synthetic user speech: Kokoro TTS at scripted speeds, measured by voice.features (librosa).',
            'scoring': 'Cumulative risk from backend/escalation.py; text-only rebuilt with refusal_before=false.',
        },
    }


def main(ids: list[str]) -> None:
    scenarios = json.loads((HERE / 'scenarios.json').read_text(encoding='utf-8'))
    OUT.mkdir(parents=True, exist_ok=True)
    for scenario in scenarios:
        if ids and scenario['id'] not in ids:
            continue
        print(f"recording {scenario['id']}", flush=True)
        data = record(scenario)
        (OUT / f"{scenario['id']}.json").write_text(json.dumps(data, indent=1, ensure_ascii=False), encoding='utf-8')


if __name__ == '__main__':
    main(sys.argv[1:])
