# DeBERTa integration plan

Goal: preserve Gemini and Ollama while adding private, offline, lazy DeBERTa inference and independent probability views.

User requests immediate implementation; use existing FastAPI/React architecture and execute inline. Never change weights or datasets. The supplied release is incomplete (only config.json); real inference verification remains blocked until the complete checkpoint is supplied.

- [x] Backend: test missing checkpoint, mapping, probability conversion, singleton loading and error responses; implement /api/deberta/analyze and /api/deberta/status.
- [x] Frontend: test local and compare routing, partial failures and unsupported display; integrate detector selector and probability panel into analyzer and live simulator.
- [x] Install compatible optional dependencies; verify checkpoint integrity, actual inference if available, backend/frontend suites and build; document exact Windows commands.

Review focus: incomplete checkpoint; missing dependencies; overlapping/timeout requests; isolated pressure-after-refusal scores; one provider failing in comparison.

Completed: recovered Desktop ZIP, verified all six files against ZIP SHA-256, used supplied tokenizer.json, installed exact release dependencies in existing Python 3.12 environment. Three real inferences match release inference.py, runtime reused. Browser verified local analyzer, Compare Both with live Gemini, and live Ollama reply with local DeBERTa probabilities. No datasets or weights modified; no commit or push performed. Review found no remaining important issues.
