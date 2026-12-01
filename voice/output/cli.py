"""Run with python -m voice.output.cli say 'Hello there'."""
import argparse
import json
import time
from pathlib import Path

from voice import config
from voice.output import build


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest='command', required=True)
    say = sub.add_parser('say')
    say.add_argument('text')
    say.add_argument('--out', default=str(config.DATA_DIR / 'speech.wav'))
    say.add_argument('--voice')
    say.add_argument('--speed', type=float, default=1.0)
    say.add_argument('--play', action='store_true')
    args = parser.parse_args()
    started = time.perf_counter()
    try:
        result = build().synthesize(args.text, args.out, voice=args.voice, speed=args.speed)
    except (ValueError, Exception) as exc:
        parser.exit(1, f'{exc}\n')
    print(json.dumps({'result': result.model_dump(), 'elapsed_s': time.perf_counter() - started}))
    if args.play:
        import sys
        if sys.platform == 'win32':
            import winsound
            winsound.PlaySound(str(Path(result.audio_path).resolve()), winsound.SND_FILENAME)
        else:
            parser.exit(1, '--play is available on Windows; open the WAV in your audio player.\n')


if __name__ == '__main__':
    main()
