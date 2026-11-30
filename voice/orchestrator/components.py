"""Component injection boundary; implementation selection belongs to registry."""
from dataclasses import dataclass, field

from voice import config, registry
from voice.contracts import SpeechInput, Synthesizer, FeatureExtractor, ReplyGenerator, Detector


@dataclass
class Components:
    speech: SpeechInput
    synthesizer: Synthesizer
    extractor: FeatureExtractor
    generator: ReplyGenerator
    detector: Detector
    impl: dict[str, str] = field(default_factory=lambda: {k: 'stub' for k in ('input', 'output', 'features', 'generator', 'detector')})

    @classmethod
    def configured(cls):
        return cls(registry.get_speech_input(), registry.get_synthesizer(), registry.get_feature_extractor(),
                   registry.get_generator(), registry.get_detector(),
                   {k: config.impl_choice(k) for k in ('input', 'output', 'features', 'generator', 'detector')})
