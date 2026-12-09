# Field Marker Sim — rules for Claude Code
- Spec: docs/spec.pdf. Numbers, formulas and message schemas there are the source of truth.
- Resolved ambiguities in the spec: docs/decisions.md (approved by the owner).
- Stack: pnpm monorepo, TypeScript strict, Vite, React 18, Zustand, Canvas2D, uPlot, Vitest, Playwright, zod.
- packages/core: pure TS, no DOM, no Node-only APIs. Shared by sim and the real robot.
- Units: SI in code (m, s, rad, m^3/s, Pa). Convert only in UI.
- Frames: world ENU (origin = base station), field (A=(0,0), u along AB), body (origin = nozzle at
  drive-axle midpoint, x forward, y left). Use bodyToWorld()/worldToField() helpers only.
- Determinism: seeded RNG (mulberry32). Same seed + config => identical run.
- Controller/EKF never read truth state. Truth is for rendering and metrics only.
- Safety logic (chapter 12) must be unit-tested: RTK lost, geofence, watchdog, e-stop, empty tank.
- UI: Hebrew RTL, numbers LTR, all strings in i18n/he.json, E-STOP always visible.
- Commands: `pnpm dev`, `pnpm test`, `pnpm test:e2e`, `pnpm lint`.
- Milestones M1..M8 in order; stop after each and summarize.
