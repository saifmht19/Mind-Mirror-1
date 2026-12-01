# Credits and licences (`mirror/`)

| Dependency | Licence | Why it is here |
|---|---|---|
| react, react-dom 19.2 | MIT | UI runtime, same as `frontend/` |
| three 0.187 | MIT | Lens and voice-orb WebGL (lazy chunk, ~126 KB gz) |
| motion 14 | MIT | Enter/exit transitions for overlays and turns |
| zustand 5 | MIT | Single app store |
| @radix-ui/react-popover 1.3 | MIT | Accessible tactic cards (focus, dismiss, collision handling), fully restyled |
| @fontsource/instrument-serif | OFL-1.1 (font), MIT (package) | Display face |
| @fontsource/ibm-plex-sans, ibm-plex-mono | OFL-1.1 (font), MIT (package) | Text and data faces |
| vite, @vitejs/plugin-react, typescript, tailwindcss, @tailwindcss/vite | MIT / Apache-2.0 (TypeScript) | Build; Tailwind for layout only |
| vitest, jsdom, @testing-library/react | MIT | Tests |
| playwright | Apache-2.0 | Screenshot QA and Lighthouse driver |
| tsx | MIT | Runs the QA script |
| lighthouse (via npx, not installed) | Apache-2.0 | Performance/accessibility audit |

Considered and dropped (lean-bundle rule): @react-three/fiber and drei (one full-screen shader plane and one sphere
need ~80 lines of plain three), GSAP (CSS transitions and motion cover the scrubber), Lenis (no long-scroll page),
d3/visx (the dial and timeline are a few SVG elements), shadcn/ui, Magic UI, React Bits, Aceternity (no effect used).

## Techniques

- Anti-aliased procedural grid lines with screen-space derivatives (`fwidth`): a widely used shader technique,
  described for example in Ben Golus, "The Best Darn Grid Shader (Yet)" (2023). Implemented independently.
- Gaussian displacement wells and barrel distortion: standard image-warping formulas.
- Value noise on the orb: the classic hash/smoothstep construction (see "The Book of Shaders", noise chapter).
- Development skills: obra/superpowers (MIT) and anthropics/skills `frontend-design` (licence in its folder),
  copied into `.claude/skills/` locally and not committed.

No third-party code was copied into `mirror/src`.
