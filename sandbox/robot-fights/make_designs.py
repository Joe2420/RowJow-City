import json
C="Full body visible inside the frame, all four legs planted, seen from a low three-quarter front angle, towering over tiny workers standing near its feet. The floor cracks and sinks under its weight. Dark industrial hangar, hard cold light from behind through haze, warm side light, deep shadows, wet concrete. Photograph of a real multi-hundred-ton machine, entirely metal, no skin, no lips, no wrinkles, no toy look, dirt, scratches, oil, weld seams, 35mm film."
RB="A monstrous four-legged war machine in the shape of a charging rhinoceros, hugely muscular front, low armoured head, massive neck hump, short legs thick as tree trunks, about two hundred tons. "
WB="A monstrous four-legged war machine in the shape of a giant dire wolf, massive hunched shoulders and deep chest, heavy broad skull with crushing steel jaws, thick powerful legs with huge claws, about one hundred tons. "
R=dict(
A_tank="Built like a main battle tank: thick sloped cast-steel armour slabs, blocks of reactive armour, a head like a solid wedge-shaped battering ram with a narrow glowing orange vision slit instead of eyes, one gigantic forged steel horn as thick as a cannon barrel, road-wheel sized joints, worn dark olive-grey paint",
B_furnace="Built from black forged iron like a moving blast furnace: overlapping heavy slabs with molten orange light glowing through the gaps, chest furnace grille, smoke stacks along the spine, a skull of layered iron plates with burning deep-set eyes, a huge jagged red-hot tipped horn",
C_stealth="Built from faceted gunmetal and black armour with razor-sharp edges, like a stealth warship: a long blade-shaped horn growing out of an angular armoured skull, thin fierce red eyes, layered shield plates over the shoulders, exposed titanium hydraulics thick as pillars",
D_dread="Built like a battleship: heavy grey naval steel hull plates, giant rivets and weld seams, a brutal bone-like steel skull with open jaw full of steel teeth, two horns in line, the front one enormous, thick anchor chains around the neck, exhaust stacks on the back",
E_mining="Built from giant mining machinery: scarred steel beams, enormous hydraulic cylinders at every joint, a lower jaw made of excavator teeth, an armoured head with two small burning yellow lamps deep inside, a massive ribbed drill horn, chipped black and dirty yellow paint",
F_beast="Built like an armoured predator: dark scratched steel muscles made of bundled cables and pistons under heavy overlapping spiked armour plates, a savage skull-like head with angry glowing amber eyes and tusks, a huge scarred curved horn and a crest of steel spikes on the hump")
W=dict(
A_tank="Built like a main battle tank: thick sloped steel armour slabs, reactive armour blocks, narrow red vision slits, jagged steel fangs, worn dark grey paint",
C_stealth="Built from faceted black and gunmetal armour with razor-sharp edges, a crest of long steel blades down the spine, thin fierce red eyes, exposed titanium hydraulics",
F_beast="Dark scratched steel muscles made of bundled cables and pistons under heavy overlapping spiked plates, a savage skull-like head with burning red eyes, huge steel fangs, a mane of steel spikes",
B_furnace="Black forged iron slabs with molten red light glowing through the gaps, smoke pouring from the jaws, burning deep-set eyes, huge fangs")
J=[]
for s in (1,2):
    J+=[dict(name=f'rhino_{k}_{s}',prompt=f'{RB}{v}. {C}',seed=s,w=1088,h=1088) for k,v in R.items()]
    J+=[dict(name=f'wolf_{k}_{s}',prompt=f'{WB}{v}. {C}',seed=s,w=1088,h=1088) for k,v in W.items()]
json.dump(J,open('designs.json','w'),indent=1);print(len(J))
