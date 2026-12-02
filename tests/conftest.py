"""Keep the suite hermetic: never send a startup warm-up request to a real local Ollama."""
import os

os.environ.setdefault('OLLAMA_SIMULATOR_WARMUP', '0')
