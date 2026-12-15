# Rebuilding the bundled syntax palette data

The shipped JSON mirrors the 32 themes in Codex CLI 0.177.4's two-face theme list, plus its six model themes. Theme notices are in `docs/third-party/syntax-themes.md` and included in release archives. Rust is only needed to regenerate data, not to build or run WebUI.

1. Create a temporary Cargo project; copy `export.rs` to `src/main.rs`. Use edition 2024 and dependencies:
   ```toml
   two-face = { version = "=0.5.1", default-features = false, features = ["syntect-fancy"] }
   syntect = { version = "=5.3.0", default-features = false, features = ["plist-load", "regex-fancy", "dump-load"] }
   serde_json = "1"
   ```
2. Copy the six `.tmTheme` files from `codex-rs/tui/assets/themes` at tag `rust-v0.177.4` into `codex/` in the temporary project.
3. Run `cargo run --quiet > palettes.json`. Check for exactly the 38 native names. Format one sorted JSON key/value pair per line and replace `packages/protocol/generated/codex-syntax-themes.json`.
