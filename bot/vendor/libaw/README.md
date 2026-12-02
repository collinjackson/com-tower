# libaw, vendored

The `/rules` command's grounding: [libaw](https://github.com/collinjackson/libaw), the open-source
AWBW rules engine, dual-licensed MIT or Apache-2.0 (`LICENSE-MIT`, `LICENSE-APACHE`).

From libaw commit `11aba9210ae8ac0600023effc25d3feb0a789d1e`:

- `pkg/`: the engine as WebAssembly for Node, built with
  `wasm-pack build crates/wasm --release --target nodejs --out-dir <dir>` (wasm-pack 0.13.1).
- `docs/`: `docs/rules/tables.md`, `docs/awbw-rule-findings.md`, `docs/rules-cases.md`,
  `docs/sources.md`.
- `data/`: `data/units.json`, `terrain.json`, `damage.json`, `cos.json`.
- `cases/`: `crates/engine/tests/cases/*.json`, the rules cases (example positions).

The docs and cases here have AWBW game ids and player names taken out ("a recorded game",
"N"); the engine and data are unchanged.

To update, rebuild and copy the same files from a newer commit, and change the hash above.
