# Finish test: charge, frames 124 to 152 (28 Dec 2026)
Idea: repaint only one frame in seven with FLUX.2 klein, then carry that paint to every other frame through the exact 3D positions from Blender. The design cannot change between frames because it is stuck to the surface.
1. proj.py tex: textured rhino render per frame. proj.py pos: for each pixel, where that surface point was in the key frame.
2. b.json: klein repaint of the middle key (138). mk.py in: carry it to the next key, rough render in the holes. klein "finish this half-done frame" (keyj.py). mk.py out: keep carried pixels, take the repaint only in the holes. Repeat outward (keys.sh).
3. patch2.py: clean outlines the repaint leaves on the wall where the robot used to stand.
4. fillin.py: every frame from its two neighbouring keys. fin2.py: dust, motion blur, sound, video.
Never give klein a finished frame as a second reference: it copies that frame's pose. A key repainted on its own gets different armour.
Known faults: v3 rhino's near foreleg separates from the shoulder when it swings back (frames 143 to 148); fast stones look streaky; ground texture is coarse close to the lens.
