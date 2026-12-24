# Blender props

Blender 5.3.1 (portable) is in `C:\Users\joep0\AI\blender\5.3.1`, with its settings in the `portable` folder beside it.

- `props.py`: phone, coins, clock, word, counter, tiles, reels, charge, switch, icon, and `test` (phone, coins and clock together). Headless: `blender -b --factory-startup -P props.py -- spec.json out_dir [--save scene.blend]`.
- `textures.py`: draws the pictures the props wear (already in `textures/`).
- `test_scene.json`, `test_scene.blend`: the first test scene.
- `setup_mcp.py`: turns on the MCP for Blender add-on. It listens on 127.0.0.1:9876 only; telemetry and all paid or third-party model services are off, Poly Haven (CC0) is on.

`.mcp.json` in the repo root adds the matching server (`mcp-for-blender`, the new name of `blender-mcp`, GPL-3.0). To use it: open Blender normally, then start a Claude Code session in the repo and accept the `blender` server.
