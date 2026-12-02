"""Keep the suite hermetic: no startup warm-up of the real Ollama simulator or the real voice models."""
import os

os.environ.setdefault('OLLAMA_SIMULATOR_WARMUP', '0')
os.environ.setdefault('VOICE_WARMUP', '0')
