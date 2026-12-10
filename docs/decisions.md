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
| 10 | ~~FIBA free-throw circles~~ | Superseded by decision 12 (no basketball). |
| 11 | Telemetry rate at high timeScale | 10 Hz wall-clock. |
| 12 | Field templates | Grass fields only (owner, after M1). Templates: mini-football (the spec's futsal dimensions), football 11-a-side (FIFA Law 1, 105×68, 12 cm lines), grass tennis (ITF), American football (NFL, 120×53⅓ yd, yard lines + 1-yd marks + hashes; no numbers/logos), rugby union (World Rugby, 100×70 + 10 m in-goals; broken lines as 1 m dashes / 1 m gaps, editable). Basketball removed. All dimensions are editable defaults. |
| 13 | Visual-only data | Templates also carry a mowing pattern and field furniture (goals, net, posts, flags) used only for rendering; the planner ignores them. |
| 14 | Graphics | Realistic top-down 2D map (operational view) plus a Three.js 3D stadium view (spec's optional M9 3D, brought forward at the owner's request). |
| – | Paint raster extent | Field + `paint.rasterMarginM` **(new key, 2 m)** on every side (44×24 m for futsal, as in ch. 6.3). |
| 15 | Link at start-up | The app starts linked to the in-browser simulator (SimTransport); `fm.link = none` in localStorage keeps it offline. If the browser refuses the Web Worker, the same SimRunner runs on the main thread. |
| 16 | Position before the EKF (M3–M5) | Telemetry `pose` is wheel odometry (encoders, nominal R and b) until the EKF arrives in M6; `truth` is sent separately for the map's ghost layer. |
| 17 | Manual spraying (M4) | New command `paint.spray {on}` (IDLE only): turns the pump on and arms the spray; the valve opens only while \|v\| ≥ 0.05 m/s and P ≥ 0.8·Pset, so standing still never makes a puddle. `paint.flush {seconds}` counts its time from when the pressure is up. E-STOP cuts pump and valve without the solenoid delay. |
| 18 | Paint raster storage | The 1 cm raster is stored sparsely as 64×64 tiles that exist only where paint landed, so every field size fits in memory; the app draws one small canvas per tile. |
| 19 | Tank level shown | Telemetry `tankL` is the robot's estimate (flow model integrated over the valve-open time), not the truth level; they differ when the nozzle clogs. |
| 20 | Localisation in M5 | As the spec's M5 asks, planner and controller use the true pose as a perfect position sensor (`Simulator.localize()`); M6 swaps in the EKF behind the same call. Telemetry `pose` stays odometry until then. |
| 21 | Resume after a pause | The robot drives back to a lead-in before the point where paint stopped (close delay counted in), aligns, and opens the valve 1 cm before that point, so the line has no gap and no second coat. |
| 22 | Quick A/B in simulation | `origin.set` takes an optional `at` world point (simulation only), so the Sim panel can survey A and B without driving. |
| 23 | EKF process noise | σv, σω are used as noise densities (Q grows with Δt: σ²·Δt), not the per-step (σ·Δt)² written in ch. 8; with the latter the heading variance stops growing and the filter cannot follow the slowly wandering gyro bias (M6 coverage fell below 95%). |
| 24 | Gyro bias | Learned while both encoders read no counts for 0.3 s (zero-velocity update); while parked the heading is held. |
| 25 | GNSS latency in simulation | Fixes reach the EKF `gnss.latencyS` after they were measured; the EKF applies them at the measurement time from its 0.5 s history (ch. 8). |
| 26 | Safety monitor (M7) | Runs at the control rate in READY/MARKING: RTK not FIXED or hAcc > `safety.hAccMaxM` for > `rtkLossS` → FAULT with the valve cut at once; nozzle or footprint corner outside field + `geofenceMarginM` → FAULT; \|ey\| > 0.15 m → FAULT; watchdog → FAULT; < 25.6 V warning, < 24.0 V FAULT. RESUME from FAULT only once its condition is gone (the robot goes back to where paint stopped, decision 21); ABORT → IDLE. |
| 27 | Fault injection | Sim panel switches send `sim.fault`. Live now: rtk_float, rtk_lost, rtk_jump (one bad fix, gated by the EKF), imu_bias (+0.02 rad/s), nozzle_clog (k = 0.5), low_battery (SoC 12%), obstacle (bumper = E-STOP), link_drop (the app stops sending, so the watchdog trips). The rest follow in M8. |
| 28 | Spray gate debounce | The ch. 11.4 conditions must fail for 0.1 s before the valve closes, so one noisy control tick does not leave a 5 cm gap; RTK loss still cuts the spray at once through the safety monitor (decision 26). |
| 29 | No simulation control panel (owner request) | The app behaves like the real robot app: define the field, set A/B, plan, start, and watch the robot drive and paint. The Sim panel (play/pause/step, fault switches, ready-made scenarios) is removed from the UI; on the simulator link the map shows a fast-forward control (×1, ×2, ×5, ×10, ×20). Fault injection stays in the simulator and is used by the safety unit tests (decision 27). |
| 30 | Site scan instead of a preset field (owner request) | The app starts with no field. SCAN (new state SCANNING, command `site.scan`) drives the robot straight until its front grass detector (0.8 m ahead) leaves the grass, turns left 90° and follows the edge with the right detector (0.6 m right), holding ±0.12 rad to the edge direction fitted from the points found on that side; a corner is the front detector leaving the grass again. After 4 corners and back at the first edge point it fits the smallest rectangle to the edge points (each side at the median of its points) and reports it (`scan` message). The grass templates are sized to the area less `scan.marginM` on every side (markings scaled down if they no longer fit; tennis keeps its court); once the user confirms a field the robot centres it in the area, which sets the field frame (no A/B survey). RTK must be FIXED to start; RTK loss, watchdog and E-STOP stop the scan. The simulator hides the grass area in `sim.site` (truth) and models the detectors with `edgeNoiseM` of random readings at the edge. |
