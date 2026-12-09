# Design decisions (resolving spec ambiguities)

Approved by the project owner before M1. The spec (`docs/spec.pdf`) stays the
source of truth; these entries only resolve places where it is contradictory
or silent. Config keys added beyond appendix C are marked **(new key)**.

| # | Topic | Decision |
|---|-------|----------|
| 1 | Corner arcs r = 0.25 m (v ≤ ωmax·r = 0.3 m/s < 0.7·v_paint) | Spray gating speed threshold is `0.7 · v_planned` of the current item, not of v_paint. Tight arcs paint a thicker line (~0.26 mm). `control.minSpraySpeedFraction` **(new key)**. |
| 2 | PAINT_DOT (0.4 s stopped) vs. puddle rule (0.3 s) | Puddle rule is disabled in PAINT_DOT. |
| 3 | Watchdog vs. timeScale | In simulation the watchdog measures wall-clock time and is frozen while the sim is paused. |
| 4 | Battery energy 240 Wh (ch. 4/13) vs. 25.6 V·10 Ah = 256 Wh (app. C) | E_nom = 240 Wh, `battery.energyWhNominal` **(new key)**. |
| 5 | 99 W in the battery acceptance test vs. ≈76 W from the ch. 13 formula | Test uses 99 W as an input as written; the sim reports the formula value. |
| 6 | Which side of AB the field lies on | +v side (left when walking from A to B). |
| 7 | Role of \|AB\| | Direction only. If \|AB\| differs from the template length by more than `safety.abLengthTolM` **(new key, 0.10 m)** → warning. |
| 8 | Line width 5 cm (basketball/tennis) vs. nozzle 8 cm | Selecting a field computes h = w / (2·tan40°) and asks the user to set the nozzle; v_paint follows. |
| 9 | Sim setup flow | Robot starts near A; RTK becomes FIXED after `sim.rtkFixAfterS` **(new key, 5 s)**; A/B set by joystick or a "quick setup" button in the Sim panel; if heading is not initialised at START, the robot drives 2 m straight first. |
| 10 | FIBA free-throw circles | Full solid circles; restricted area as a semicircle only. No dashed lines in v1. |
| 11 | Telemetry rate at high timeScale | 10 Hz wall-clock. |
| – | Paint raster extent | Field + `paint.rasterMarginM` **(new key, 2 m)** on every side (44×24 m for futsal, as in ch. 6.3). |
