import json
r="the mechanical rhinoceros from image 1";w="the mechanical wolf from image 1";w2="the mechanical wolf from image 2";r1="[RHINO]"
K="Keep the exact same machine design, armour plates and scratched steel, but a completely new pose and camera angle."
A="Ruined industrial combat arena at night, broken concrete floor, huge steel girders, hanging cables, cold blue-white floodlights cutting beams through thick smoke behind, small warm fires, deep shadows, bright rim light on metal edges."
S="35mm film still from a live-action blockbuster, real full-size practical machine as tall as a two-storey house, crushing weight, dust in the air, natural film grain."
two="Two clearly separate machines."
R=['rhino.png'];W=['wolf.png'];B=['rhino.png','wolf.png']
P=[
('S07_charge',f"24mm lens half a metre above the floor, racing backwards just ahead: {r} gallops straight at the lens, horn lowered at the viewer, both front legs off the ground, body stretched, concrete slabs exploding up behind the hooves, floor and background streaked with motion blur, camera tilted.",R),
('S08_claw_rake',f"35mm lens, side on: {w2} is in mid-air alongside {r}, raking its front claws down the rhino's shoulder, a thick armour plate peels off, jet of white sparks and hydraulic mist, the rhino buckles sideways. {two}",B),
('S13_collision',f"35mm lens, low side view, slow motion: {r} on the left drives its horn up under the chest of {w2} leaping from the right, the wolf's chest armour bends and splits, its legs are flung out, metal shards and a shock ring of dust, the white flash of impact lights the undersides of both. {two}",B),
('S11_flash_strike',f"18mm lens right behind its shoulder: {w} dashes forward at impossible speed in a zigzag, body smeared by motion blur, red light trails from its eyes drawn through the smoke behind it, claws tearing sparks from the floor.",W),
('S12_full_charge',f"85mm lens, low three-quarter close view: {r} rising from one knee, armour plates on neck and shoulders sliding open, white-hot reactor and spinning gears inside, horn glowing blue-white with thin electric arcs, exhaust blasting from vents, small stones lifting off the floor.",R),
('S05_wolf_howl',f"35mm lens, one metre high: {w} throws its head back and howls, jaws wide, blade plates along its spine snapping upright with red heat between them, steam bursting from its neck.",W),
('S09_bite',f"24mm lens looking over the wolf's back: {w2} stands on top of the back of {r} and bites into its armoured neck, steel fangs punching through plate, sparks, the rhino bucks and twists with its head thrown up. {two}",B),
('S10_thrown',f"35mm lens, low, from behind a steel column: {w} flies backwards through the air and smashes into the column, the steel buckles around its body, rivets and rubble bursting toward the lens.",W),
('S14_slam',f"24mm lens looking straight down from above: {w} hits the concrete on its back, legs in the air, a crater cracking outward under it, ring of dust racing away.",W),
('S15_aftermath',f"35mm lens at floor level: {w2} lies broken on its side in the near foreground, its red eye dying. Behind it {r}, damaged, armour missing, walks out of the smoke as a backlit silhouette with a faintly glowing horn. {two}",B),
('S06_faceoff',f"24mm lens, very wide, low, past foreground wreckage: on the left {r} with its horn lowered, far across the huge ruined hall on the right {w2} crouched to pounce, small against enormous girders and walkways, floodlights between them. {two}",B),
('S02_rhino_walk',f"24mm lens, eighty centimetres high, beside it: {r} walks heavily out of a dust cloud from left to right, full body side view, one front hoof scraping the concrete, gears and hydraulics moving in the shoulder, hot exhaust from the vents.",R),
('S01_hoof',f"24mm lens thirty centimetres off the floor: the armoured front hoof of {r} fills the frame and smashes into the concrete, slabs tilt up, a ring of dust and fragments races at the lens, a few sparks.",R),
('S03_rhino_eye',f"85mm lens at head height: extreme close-up of the head of {r}, amber eye just lighting up in the dark, exhaust snorting from the steel nostrils, horn beginning to glow.",R),
('S04_wolf_eye',f"85mm lens, extreme close-up: the face of {w} in darkness, one red eye switching on, steam between damaged plates, steel jaw starting to open, razor thin focus.",W)]
J=[dict(name=f'{n}_{s}',prompt=f'{p} {K} {A} {S}',refs=f,seed=s,w=864,h=1536) for s in (1,2,3) for n,p,f in P]
json.dump(J,open('jobs.json','w'),indent=1);print(len(J))
