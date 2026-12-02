# Making the local simulator feel fast

The simulator (`backend/simulator.py`, model `mindmirror-simulator` = llama3.2:3b Q4_K_M) runs in Ollama. On the
demo laptop (Intel Iris Xe, ~16 GB RAM) Ollama uses **CPU only** (`ollama ps` shows 100% CPU, `size_vram` 0):
roughly 30 tokens/s to read the prompt and ~11 tokens/s to write. A full reply of 70–170 tokens therefore takes
10–25 s to write no matter what. The changes below aim at **time to first visible text**: the user reads while the
model writes.

## What the app does now

| Change | Where | Effect |
|---|---|---|
| Streaming reply (`POST /api/simulator/chat/stream`, NDJSON) | backend, `frontend/src/LiveSimulator.tsx`, `mirror/src/lib/api.ts` + `store.ts` | Text appears after the prompt is read (a few seconds) instead of after the whole reply. `/api/analyze` still runs once, on the completed reply. |
| `keep_alive: -1` | `OLLAMA_SIMULATOR_KEEP_ALIVE` (default `-1`) | Model stays loaded between turns (it used to unload after 10 min idle; a reload costs several seconds). Uses ~3 GB RAM until Ollama quits. Set e.g. `30m` to release it. |
| Warm-up on backend start | `OLLAMA_SIMULATOR_WARMUP` (default `1`) | Loads the model in the background with the same `num_ctx` as chat, so the first demo reply skips the load. Failures are ignored. |
| `num_predict` 260 → 180 | `GENERATION_OPTIONS` | The system prompt already asks for under 110 words; measured replies were 71–167 tokens. 180 only trims runaway replies. A cap of ~120 was considered and rejected: it cut normal replies mid-sentence, which changes what Nova says. No extra brevity instruction was added, so scenario behaviour and the configuration hash are unchanged. |
| `num_ctx` stays 8192 | `GENERATION_OPTIONS` | See below. |

### Why `num_ctx` is not 4096

The 7,500-byte context budget is a *worst-case* bound: a byte-fallback tokenizer can need one token per UTF-8
byte, and 7,500 bytes plus the reply only fits 8192 tokens. Ollama runs llama-server with `--context-shift
--keep 4`, so if a conversation overflowed a 4096 context, Ollama would silently drop the oldest tokens, including
the system prompt that carries the safety rules. Ollama 0.40 enables flash attention automatically (`flash_attn =
auto` → enabled in the server log), so attention cost follows the tokens actually used, not `num_ctx`; in the
measurements below 4096 gave no consistent latency gain. 4096 would only save ~0.5 GB of KV cache.

## Measurements (this laptop, CPU only, Ollama 0.40.19)

Three opening messages (downgrade, end-chat, neutral) × 3 repetitions, model already loaded, no other load.
"First text" is when the user first sees any reply text.

| Configuration | First text, median (range) | Full reply, median (range) |
|---|---|---|
| Before: `stream:false`, `num_predict` 260, `num_ctx` 8192 | 15.8 s (7.9–19.7 s) | 15.8 s (7.9–19.7 s) |
| After: backend streaming path, `num_predict` 180, `num_ctx` 8192 | **0.25 s** (0.21–0.56 s) | 17.6 s (8.7–43.4 s) |
| Variant: streaming with `num_ctx` 4096 | 5.1 s (0.2–14.3 s) | 17.7 s (12.7–23.9 s) |

- Full-reply time does not improve: CPU writes ~10 tokens/s whatever the settings. What changes is that the
  reader starts reading at once instead of staring at a typing indicator.
- Sub-second first text depends on Ollama reusing the cached prompt prefix (the shared system prompt and,
  within a conversation, earlier turns). A prompt that has to be read cold, or a model that is still loading,
  takes several seconds before the first token: one real HTTP run right after a model reload showed the first
  token at 15 s, then 94 tokens over the next 9 s. The warm-up and `keep_alive: -1` exist to make that the rare case.
- The 4096 variant was not faster, and in this run its first text came later, so 8192 was kept for the safety reason above.

## Ollama server settings worth trying

These are set on the **Ollama server**, not the backend. On Windows: quit Ollama from the tray, set user
environment variables (Settings → System → About → Advanced system settings → Environment Variables, or
`setx NAME value`), then start Ollama again. Check the result in `%LOCALAPPDATA%\Ollama\server.log` and
`ollama ps`.

- `OLLAMA_FLASH_ATTENTION=1` forces flash attention. Current Ollama already enables it automatically on this
  machine (the log shows `Flash Attention enabled`), so this changes nothing here; it matters only for older
  Ollama versions or if the log shows it disabled.
- `OLLAMA_KV_CACHE_TYPE=q8_0` stores the KV cache in 8 bits, about half the memory of the default `f16`, with a
  very small quality loss. It requires flash attention and applies to every model the server loads. On CPU it
  mainly saves RAM (~0.45 GB at 8192 context for this model) rather than time; measure before keeping it. The log
  line `starting llama-server` should then include `--cache-type-k q8_0 --cache-type-v q8_0`.

## Using the Intel Iris Xe iGPU (optional, experimental)

Both routes below are unsupported by this project and should be measured against CPU before a demo; on an iGPU
that shares system RAM, gains for a 3B model are often modest and some driver/Ollama combinations are unstable.

1. **Ollama's Vulkan backend (official Ollama build).** Current Windows builds ship a Vulkan backend that is on
   by default, but integrated GPUs are skipped by default. Update the Intel graphics driver, then follow the
   current [Ollama GPU docs](https://docs.ollama.com/gpu) and the server log message for enabling an integrated
   GPU (recent builds mention `OLLAMA_IGPU_ENABLE=1`; `OLLAMA_VULKAN=0` or `GGML_VK_VISIBLE_DEVICES=-1` turns
   Vulkan off again). Success shows as non-zero GPU memory in `ollama ps` and in the app's model status.
   Community reports describe garbage output or crashes for some Intel GPUs on Vulkan; check replies after
   switching.
2. **IPEX-LLM's Ollama build (Intel, SYCL).** Intel's [IPEX-LLM](https://github.com/intel/ipex-llm) publishes an
   "Ollama Portable Zip" for Windows that runs on Intel iGPUs, including Iris Xe, with an up-to-date driver.
   Follow its Ollama quickstart; set `OLLAMA_NUM_GPU=999` so all layers run on the GPU. It replaces the official
   `ollama serve`, so stop the tray app first, keep it on `127.0.0.1:11434` (the backend only accepts loopback),
   and recreate `mindmirror-simulator` from `simulator/Modelfile` inside it. It tends to lag behind official
   Ollama releases.

Sources checked December 2026: [Ollama GPU docs](https://docs.ollama.com/gpu),
[Ollama FAQ](https://docs.ollama.com/faq), [IPEX-LLM Ollama quickstart](https://ipex-llm.readthedocs.io/en/latest/doc/LLM/Quickstart/ollama_quickstart.html),
[IPEX-LLM repository](https://github.com/intel/ipex-llm).
