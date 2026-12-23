# Wire router benchmark

`npm run bench:router` routes circuits with `repairWires` (src/utils/wiringEngine.ts) and reports, per group, the
routing time and the quality of the result: total wire length, bends, crossings, shorts (routed nets that join pins of
different input nets, from the router's unsafe fallback) and opens (input nets the routing splits).

Groups (one process each, `--groups=` to pick, `--timeout=` seconds a group):

- `presets`: every built-in example circuit and the ICs it brings, with their wires as written
- `rtl`: the RV32I template's unit ICs
- `alu`, `regs`: the gate-level ALU and register file of tests/v3-gate-level
- `regs-part`: the register file's first 1500 wires (a quick big case; the old router needed about 2 minutes on it)

Every case's routing is hashed and compared with `golden.json`; a different routing is listed as `DIFF` with the
metrics before and after, and fails the run. After a deliberate routing change, `--write-golden` records the new one.

Options: `--reps=N` (best of N), `--only=<part of a case name>`, `--json` (all rows).

Circuits under 300 routed connections use the exact plain search, so the presets' routing must not change; bigger
ones use the A* search of the big mode, whose results may change with the router (check the metrics, then re-record).

Measured on the development machine (busy, so times vary by about 30 %):

| case | before | after | quality before -> after |
| --- | --- | --- | --- |
| presets, 185 cases | 21.2 s | 11.9 s | identical routing |
| gate ALU, 2422 wires | 130 s | 1.6 - 2.7 s | shorts 139 -> 72, length 2.99 M -> 3.14 M, bends 5670 -> 5720 |
| gate REGS, first 1500 wires | 131 s | 0.9 - 2.3 s | shorts 8 -> 7, length 712 k -> 670 k, bends 1243 -> 1212, crossings 12306 -> 10772 |
| gate REGS, 10501 wires | > 60 min (stopped) | 18 - 33 s | shorts 1504 (the sheet has no layout care: 4167 connections find no free route) |
