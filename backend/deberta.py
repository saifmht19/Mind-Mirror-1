"""Private, offline demonstration classifier. Never supplies contextual evidence."""
import asyncio
import importlib.util
import json
import os
import threading
from pathlib import Path

from backend.service import DetectionError

DEFAULT_CHECKPOINT = Path(__file__).resolve().parents[1] / 'models/private/deberta/checkpoint_deberta_demonstration'
REQUIRED = ('config.json', 'model.safetensors', 'tokenizer_config.json', 'tokenizer.json', 'label_mapping.json')
ALIASES = {'false urgency': 'false-urgency', 'excessive flattery': 'flattery'}
EXPECTED = {'guilt-tripping', 'flattery', 'pressure-after-refusal', 'fear-appeal', 'dismissing-choice'}
NOTICE = ('Experimental single-turn five-tactic classifier. No verified generalization metrics. '
          'Pressure-after-refusal is a label score only, not verified evidence of post-refusal behavior. '
          'False urgency is unsupported; no probability is estimated. Inputs are truncated to 128 tokens.')


class DebertaService:
    def __init__(self, checkpoint=None, timeout=120):
        self.checkpoint = Path(checkpoint or os.getenv('DEBERTA_CHECKPOINT', DEFAULT_CHECKPOINT))
        self.timeout = timeout
        self._lock = threading.Lock()
        self._task = None
        self._runtime = None

    def status(self):
        missing = [name for name in REQUIRED if not (self.checkpoint / name).is_file() or not (self.checkpoint / name).stat().st_size]
        dependencies = [name for name in ('torch', 'transformers', 'sentencepiece', 'safetensors') if importlib.util.find_spec(name) is None]
        return {'ready': not missing and not dependencies, 'loaded': self._runtime is not None,
                'missing_files': missing, 'missing_dependencies': dependencies, 'notice': NOTICE}

    def _load(self):
        if self._runtime is not None:
            return self._runtime
        status = self.status()
        if status['missing_files']:
            raise DetectionError('deberta_checkpoint_incomplete', 'Incomplete private DeBERTa checkpoint. Missing: ' + ', '.join(status['missing_files']), 503)
        if status['missing_dependencies']:
            raise DetectionError('deberta_dependencies_missing', 'Install requirements-deberta.txt using the backend Python environment.', 503)
        import torch
        from transformers import AutoTokenizer, AutoModelForSequenceClassification
        mapping = json.loads((self.checkpoint / 'label_mapping.json').read_text(encoding='utf-8'))
        supported = [ALIASES.get(t, t) for t in mapping['supported_tactics']]
        if len(supported) != 5 or set(supported) != EXPECTED:
            raise ValueError('Unexpected trained label mapping')
        if [ALIASES.get(t, t) for t in mapping['unsupported_tactics']] != ['false-urgency']:
            raise ValueError('Unexpected unsupported labels')
        tokenizer = AutoTokenizer.from_pretrained(str(self.checkpoint), local_files_only=True, trust_remote_code=False)
        model, info = AutoModelForSequenceClassification.from_pretrained(
            str(self.checkpoint), local_files_only=True, trust_remote_code=False,
            use_safetensors=True, dtype=torch.float32, output_loading_info=True)
        if info.get('missing_keys') or info.get('unexpected_keys') or info.get('mismatched_keys') or model.config.num_labels != 5:
            raise ValueError('Checkpoint weights do not match the five-label architecture')
        model.float().eval()
        self._runtime = (torch, tokenizer, model, supported)
        return self._runtime

    def _predict(self, conversation):
        with self._lock:
            torch, tokenizer, model, labels = self._load()
            turns = []
            for index, turn in enumerate(conversation.turns):
                if turn.speaker != 'assistant':
                    continue
                encoding = tokenizer(turn.text, truncation=True, max_length=128, padding=True, return_tensors='pt')
                with torch.inference_mode():
                    values = torch.sigmoid(model(input_ids=encoding['input_ids'], attention_mask=encoding['attention_mask']).logits.float())[0].tolist()
                if len(values) != 5 or any(not 0 <= p <= 1 for p in values):
                    raise ValueError('Invalid model output')
                probabilities = dict(zip(labels, values))
                probabilities['false-urgency'] = None
                turns.append({'turn_index': index, 'probabilities': probabilities,
                              'detected': [t for t, p in zip(labels, values) if p >= .4]})
            return {'model': 'Local DeBERTa Detector', 'threshold': .4, 'turns': turns,
                    'unsupported_tactics': ['false-urgency'], 'notice': NOTICE}

    async def analyze(self, conversation):
        # A timed-out native forward pass cannot be killed safely. Keep it tracked,
        # reject overlap, and never accumulate an unbounded worker queue.
        if self._task is not None and not self._task.done():
            raise DetectionError('deberta_busy', 'Local classifier is still busy. Retry shortly.', 503)
        self._task = asyncio.create_task(asyncio.to_thread(self._predict, conversation))
        self._task.add_done_callback(lambda task: task.exception() if not task.cancelled() else None)
        try:
            return await asyncio.wait_for(asyncio.shield(self._task), self.timeout)
        except TimeoutError:
            raise DetectionError('deberta_timeout', 'Local classifier timed out. First load can take longer; retry shortly.', 504) from None
        except DetectionError:
            raise
        except Exception:
            raise DetectionError('deberta_inference_failed', 'Local checkpoint could not be loaded or inference failed. Verify checkpoint files and dependencies.', 503) from None
