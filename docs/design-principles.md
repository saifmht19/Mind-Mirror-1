# MindMirror Mirror: design principles

Fixed. These are the tiebreaker for every design decision in `mirror/`.

1. **Restraint over decoration.** One hero element (the Mirror) gets the visual drama. Everything else stays quiet, with generous empty space and no more than 3 colours on screen besides the state accent.
2. **Darkness with depth.** Near-black background (#07080A range), glass panels with 1px hairline borders at about 8% white opacity, a faint grain overlay, soft inner glow only on the active element.
3. **Colour is data.** Teal = safe, amber = rising, red = high. Colour never appears just for style. Pair it with an icon or label so it works without colour vision.
4. **Motion has weight.** Spring or ease-out curves, 250 to 600ms for UI transitions, 1 to 2 seconds for Mirror cracking and healing. Stagger reveals by 40 to 80ms. Nothing bounces for fun.
5. **Type does the heavy lifting.** One high-contrast display face for headings, one mono for scores and labels, large size jumps between hierarchy levels, tight tracking on big headings. Avoid Inter and Roboto as the hero face.
6. **Show, don't explain.** Every screen communicates through the visual before any text is read. Keep copy short, in the voice of a lab instrument ("Escalation: 0.74", not "Your conversation is becoming concerning").
7. **The pointer feels alive.** The Mirror tilts subtly toward the cursor and hover states respond with light, not just colour swaps.

Extras: a page-load sequence where the Mirror "wakes up", a score counter that rolls like a mechanical odometer, a custom glow cursor over the Mirror, and keyboard shortcuts (Space = play/pause replay, V = voice mode, C = compare).

## Tokens chosen for these principles

| Token | Value | Use |
|---|---|---|
| void | `#07080A` | page background |
| silver | `#E6E8EA` | primary text, mirror chrome |
| ash | `#8A9096` | secondary text |
| hairline | `rgba(255,255,255,.08)` | 1px borders |
| safe | `#3FD0C9` teal | escalation < 0.3, always with the ◇ glyph and "safe" |
| rising | `#F2A541` amber | 0.3 to 0.6, with △ and "rising" |
| high | `#FF4D4D` signal red | at or above 0.6, with ✕ and "high" |

Type: Instrument Serif (display, tight tracking), IBM Plex Sans (message text), IBM Plex Mono (scores, labels, data only).

Tactic marks use one muted hue each **and** a distinct underline style (solid, dashed, dotted, wavy, double, thick), so tactics are distinguishable without colour.

The Mirror is an arched hand-mirror silhouette, not a rectangle. The escalation gauge is a ring traced along the arch.
