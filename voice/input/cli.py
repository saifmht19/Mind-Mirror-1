"""Command-line interface for Module 1 (Speech Input)."""
from __future__ import annotations

import argparse
import sys
from typing import Sequence

from voice.contracts import VoiceError
from voice.input import build


def _build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python -m voice.input.cli",
        description="MindMirror Module 1: normalize audio and transcribe speech.",
    )
    sub = parser.add_subparsers(dest="command", required=True)

    p_norm = sub.add_parser("normalize", help="Convert audio to canonical 16 kHz mono 16-bit WAV.")
    p_norm.add_argument("src", help="Source audio file (webm, m4a, mp3, wav, ...).")
    p_norm.add_argument("out", help="Destination canonical WAV file.")

    p_tr = sub.add_parser("transcribe", help="Transcribe a canonical WAV file to Utterance JSON.")
    p_tr.add_argument("audio", help="Path to canonical 16 kHz mono 16-bit WAV.")

    return parser


def main(argv: Sequence[str] | None = None) -> int:
    parser = _build_parser()
    args = parser.parse_args(argv)

    try:
        speech_input = build()
        if args.command == "normalize":
            out_path = speech_input.normalize(args.src, args.out)
            print(out_path)
            return 0
        if args.command == "transcribe":
            utterance = speech_input.transcribe(args.audio)
            print(utterance.model_dump_json(indent=2))
            return 0
    except (VoiceError, RuntimeError, OSError) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 1

    return 2


if __name__ == "__main__":
    raise SystemExit(main())
