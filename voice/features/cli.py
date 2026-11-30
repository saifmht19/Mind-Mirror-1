"""Command-line interface for voice feature extraction."""

import argparse
import json
import sys

from voice.contracts import FeatureExtractionError
from voice.features import build


def main() -> int:
    parser = argparse.ArgumentParser(
        description="Extract voice features from a canonical WAV file."
    )
    parser.add_argument(
        "command",
        choices=["extract"],
        help="Operation to perform.",
    )
    parser.add_argument(
        "audio_path",
        help="Path to the input WAV file.",
    )
    parser.add_argument(
        "--segments",
        help="Optional JSON file containing segment texts.",
    )

    args = parser.parse_args()

    segments = None

    if args.segments:
        try:
            with open(args.segments, "r", encoding="utf-8") as file:
                segments = json.load(file)

            if not isinstance(segments, list):
                parser.error("--segments must contain a JSON list")

        except (OSError, json.JSONDecodeError) as exc:
            print(f"Could not read segments file: {exc}", file=sys.stderr)
            return 1

    try:
        extractor = build()
        result = extractor.extract(
            args.audio_path,
            segments=segments,
            role="user",
        )

        print(
            json.dumps(
                result.model_dump(mode="json"),
                indent=2,
                allow_nan=False,
            )
        )
        return 0

    except FeatureExtractionError as exc:
        print(f"Feature extraction failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())