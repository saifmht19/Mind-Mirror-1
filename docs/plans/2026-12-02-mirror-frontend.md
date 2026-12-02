# Plan: MindMirror lens frontend (`mirror/`, branch `frontend-mirror`)

Design: `docs/superpowers/specs/2026-12-02-mirror-frontend-design.md`. Principles: `docs/design-principles.md`.

| Step | Scope | Commit | Verification |
|---|---|---|---|
| 1 | API layer (`lib/api.ts`), Turn model, adapters, replay, catch logic, fixtures recorded with real detectors | d7e452f | 14 unit tests |
| 2–4 | Tokens, type, transcript + tactic marks, timeline, lens shader (redesigned from cracked mirror after user feedback) | 95c246f | browser checks, screenshots |
| 5–8 | Compare (3 detectors, synced replay), voice orb (live `/api/voice`), tactic dial, mobile strip, docs | 3d02e34 | browser checks |
| QA | Screenshot loop with independent reviewer, a11y and layout fixes, audit script, critique | e497746 | 15 tests, axe 0 violations, `qa/critique-steps-4-6.md` |

Deviations from the brief, with reasons:
- Hero is a lens with a tactic-warped grid, not a cracked mirror (user found the mirror tacky mid-build).
- R3F/drei, GSAP, Lenis, d3, shadcn/Magic UI dropped under the lean-bundle rule (`docs/credits.md`).
- Lighthouse could not launch Chrome on this machine; equivalent FCP/LCP/CLS/TBT + axe numbers are reported instead.
- Human checkpoints after steps 4–6 were waived by the user ("don't wait for my approval"); artifacts are in `mirror/qa/`.

Open follow-ups: lighter Compare rendering on software WebGL; QA capture of offline/error states; a live microphone
run of Voice mode against a restarted backend; simulator speed (separate task card).
