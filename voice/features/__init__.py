"""Voice feature extraction module."""

from .extractor import LibrosaFeatureExtractor


def build() -> LibrosaFeatureExtractor:
    """Build the real voice feature extractor."""
    return LibrosaFeatureExtractor()


__all__ = ["build", "LibrosaFeatureExtractor"]
