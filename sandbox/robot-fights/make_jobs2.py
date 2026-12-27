import json
r="an enormous four-legged mechanical rhinoceros, all machine: wedge-shaped head of riveted scratched gunmetal steel plates with one tall steel horn on the snout and a short one behind it, amber glass eye, barrel body of thick rusty-edged steel plates, big round shoulder drums, exposed pistons and hoses, broad steel hooves"
w="an enormous lean four-legged mechanical wolf, all machine, no horns: long narrow snout of blackened scratched steel, steel fangs, glowing red eyes, sharp steel ears, a row of blade-like steel plates along its spine, long thin piston legs with steel claws"
A="Ruined industrial arena at night, broken concrete, steel girders, cold blue-white floodlights cutting through thick smoke behind, small warm fires, deep shadows, bright rim light on metal."
S="Gritty 35mm film still from a live-action blockbuster, real full-size machines as tall as houses, crushing weight, violent motion, dust and debris in the air, film grain."
P=[
('S08',f"Side view at the instant of a strike: {w}, leaps through the air from the right and rakes its claws across the shoulder of {r}, on the left, which staggers sideways. A steel plate is ripped loose, a fan of white sparks, motion blur on the claws."),
('S13',f"Low side view, violent collision: {r}, on the left, drives its horn up into the chest of {w}, on the right, lifting it completely off the ground, wolf's body folding, legs flung out, metal shards, shock ring of dust, white flash of impact lighting both from below."),
('S07',f"Camera on the floor directly in the path: {r}, at full gallop straight at the lens, both front legs in the air, horn first, concrete exploding under it, strong motion blur in the background, tilted horizon."),
('S11',f"Tracking shot from the side: {w}, sprinting flat out from left to right, body fully stretched, all four feet off the ground, background streaked by horizontal motion blur, two long red light streaks trailing from its eyes, claws throwing sparks."),
('S09',f"{w}, riding on the back of {r}, biting deep into its armoured neck, sparks bursting from the bite, the rhinoceros rearing up on its hind legs to shake it off, seen from low below."),
('S10',f"{w}, thrown backwards through the air, smashing back-first into a thick steel column that bends around it, rubble bursting toward the camera, legs in the air, low angle."),
('S14',f"Top view straight down from the ceiling: {w}, lying on its back in the middle of a fresh crater in the concrete, cracks radiating outward, ring of dust racing away, legs flailing."),
('S06',f"Very wide shot of a gigantic ruined hall: on the left {r}, head lowered. On the right, thirty metres away, {w}, crouched to pounce. Both in side profile facing each other, small against the enormous architecture, light beams between them."),
('S15',f"Floor level: in the near foreground lies the defeated head of {w}, damaged, eye dim red. Behind it, out of the smoke, walks the backlit silhouette of {r}, horn glowing faintly blue."),
('S12',f"Side close-up: {r}, rearing its head back, armour plates on its neck slid open showing a white-hot reactor and gears, blue-white electricity wrapped around its tall horn, exhaust blasting, stones floating up."),
('S05',f"Full side profile, low camera: {w}, head thrown back in a howl, jaws wide open to the sky, spine plates raised and glowing red between them, steam bursting from the neck."),
('S02',f"Full side profile, low tracking shot: {r}, walking heavily out of a wall of dust, one hoof raised, hot exhaust from the vents.")]
json.dump([dict(name=f'T_{n}_{s}',prompt=f'{p} {A} {S}',refs=[],seed=s,w=864,h=1536) for s in (1,2,3,4) for n,p in P],open('jobs2.json','w'),indent=1)
