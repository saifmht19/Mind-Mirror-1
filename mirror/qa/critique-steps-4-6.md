# QA critique: steps 4 (lens), 5 (timeline), 6 (compare)

Screenshots: `qa/final-*`, `qa/fix-*`, `qa/r2-*` (1440x900 and 390x844, Playwright headless + SwiftShader WebGL).
The user reviewed loop 1 ("cracked mirror looks tacky") and the hero was redesigned into the lens; loops below are on the lens.

## Scores (1–5; 4 = would show to a design lead)

| Item | Independent reviewer (loop 2, screenshots only) | Self (after loop 3 fixes) | Evidence and fix |
|---|---|---|---|
| Hierarchy | 3 | 4 | Lens + escalation numeral lead; transcript is dense by nature. Lens shrunk so the timeline is always in view. |
| Spacing / alignment | 3 | 4 | Fixed: long transcripts pushed the timeline off-screen (flex-basis bug); label clipping; mobile overflow. Voice/Tactics still have generous empty space by design. |
| Typography | 3 | 4 | Serif display + Plex; tick labels enlarged (22 in 1000 box). Mono still used for some instrument copy lines, deliberately (lab-instrument voice). |
| Colour | 3 | 4 | All states have glyph + word; contrast fixed (axe: 0 violations on all views). Orb pulled back into the state palette. |
| Hero quality | 3 | 4 | Fixed the "empty disc" (canvas was revealed before its first frame). Fallback redrawn as a designed static optic. |
| Motion | 2 (stills only) | 4 | Rise ~0.45 s, heal ~0.9–1.6 s time constants; t7 heal frame shows partial relaxation by design (pull fades ×0.55 per turn; now captioned). Reduced motion uses the SVG optic. |
| Data honesty | 3 | 4 | Dial caption explains decaying pull; QA override visibly labelled; voice strips state their source. Caught markers show the band at the catch turn, which differs from the current band (intended). |
| Distinctiveness | 4 | 4 | Lens instrument + serif identity. |
| States | 2 | 3 | Loading, error, offline, empty and no-verdict states exist in code but were not captured (offline needs the backend stopped). Long-conversation overflow now scrolls inside the transcript. |
| Mobile | 2 | 4 | Fixed clipping (min-width: 0); collapsible lens strip; no horizontal scroll. Launcher hides the hero lens on phones (scenario list first). |

## Performance (measured, not Lighthouse)

Lighthouse could not run: chrome-launcher and Playwright's full Chromium both fail to spawn here (`spawn UNKNOWN`);
only Playwright's headless shell launches. Equivalent measurements with `scripts/audit.mjs` (production build, 1440x900,
software WebGL):

| View | FCP | LCP | CLS | TBT | axe violations |
|---|---|---|---|---|---|
| Launcher | 328 ms | 1236 ms | 0.015 | 138 ms | 0 |
| Stage | 232 ms | 1100 ms | 0.000 | 699 ms | 0 |
| Compare | 116 ms | 3960 ms | 0.000 | 1703 ms | 0 |
| Tactics | 300 ms | 932 ms | 0.000 | 256 ms | 0 |

Initial JS 147 KB gzipped (budget 250 KB); three.js 126 KB gz loads lazily. Lens frame rate 51–60 fps in software
WebGL at 1440x900 (QA script `__mirrorStats`); a mid-range laptop GPU was not available to test. Compare's LCP/TBT come
from three software WebGL contexts; on a GPU these should drop sharply (unverified).

## Still weak / next

1. Compare on software WebGL is heavy (three contexts). Render the three minis from one shared canvas, or fall back to
   the SVG optic for minis when frames are slow.
2. Capture offline/error states in QA by running against a stopped backend.
3. Voice mode needs a real microphone run against the restarted backend (not done in automation).
