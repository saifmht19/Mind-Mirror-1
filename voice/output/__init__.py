"""voice.output -- NOT IMPLEMENTED YET. Owner: see voice/README.md and voice/docs/. Replace this file."""


def build():
    from .kokoro_tts import KokoroSynthesizer
    return KokoroSynthesizer()
