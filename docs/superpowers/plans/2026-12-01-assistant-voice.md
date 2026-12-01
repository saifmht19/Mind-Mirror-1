# Assistant Voice Implementation Plan

Goal: compare Nova's actual synthesized delivery with a matched normal-speed baseline.
Architecture: optional typed analysis on TurnResult; asynchronous on-demand API job; independent UI polling and playback.
Spec: frontend/src/voice/ASSISTANT_VOICE_DESIGN.md

- [x] Extend contracts with paired audio/features and status, preserving existing detector semantics.
- [x] Add session-scoped comparison job and routes; validate speeds, redact paths, register audio, clean temporary files and prevent deleted-session resurrection.
- [x] Add visible analysis panel with content explanation, measured feature differences, playback, user reaction labels and errors.
- [x] Test role attribution, speed validation, polling, file redaction and deletion; run voice suite and frontend build/tests.

Ruling: use the approved existing workspace and inline execution; do not commit unrelated ongoing changes. Normal-speed output is reused as the baseline; changed delivery is a separately labeled experiment. Contract includes delivered_audio in addition to the design's baseline_audio, since both clips need registered playback.


Validation: voice suite 113 passed, 9 skipped; existing frontend 30 passed; new paired-measurement UI test passed; production build passed with existing bundle-size warning. Review found long-audio normalization and late-worker cleanup issues; both addressed. Backend health reports contract 1.2.0 with real components. Live comparison with real models remains untested.
