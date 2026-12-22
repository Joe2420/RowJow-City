"""Turns on the MCP for Blender add-on (github.com/ahujasid/mcp-for-blender, once "blender-mcp") in the portable Blender,
listening on this PC only, with every paid or third-party asset service off. Poly Haven (CC0) stays on.
  blender -b -P sandbox/blender/setup_mcp.py -- <path to the package's bundled addon.py>"""
import sys
import bpy

bpy.ops.preferences.addon_install(filepath=sys.argv[sys.argv.index("--") + 1], overwrite=True)
bpy.ops.preferences.addon_enable(module="addon")
p = bpy.context.preferences.addons["addon"].preferences
for name in p.bl_rna.properties.keys():
    if name.startswith("use_"):
        setattr(p, name, name == "use_polyhaven")
p.allow_remote_connections = False
p.telemetry_consent = False
p.auto_start_server = True
if hasattr(p, "settings_migrated"):
    p.settings_migrated = True
bpy.context.preferences.view.show_splash = False
bpy.ops.wm.save_userpref()
print("SETTINGS", {k: getattr(p, k) for k in p.bl_rna.properties.keys() if k.startswith(("use_", "allow_", "auto_", "telemetry"))})
