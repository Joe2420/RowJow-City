"""paint.py [shots] : paints every key picture, middle of each shot first, then outwards"""
import torch,sys,json,time,gc,os,subprocess
from diffusers import Flux2KleinPipeline,Flux2Transformer2DModel,AutoencoderKLFlux2,FlowMatchEulerDiscreteScheduler
from transformers import AutoTokenizer,Qwen3ForCausalLM
from PIL import Image
from plan import *
torch.set_num_threads(4); d='/root/k4'; B=torch.bfloat16; PY='/root/f2/bv/bin/python'; FN='/root/fn/'
A="Turn this rough 3D render into one real 35mm film frame from a live action blockbuster. Do not change the shape, pose, size or position of anything, keep the same camera and framing, add no creatures. "
Z=" Everything is worn, dirty and real: dry, hard, hammered black steel plate with bolted seams, rivets, bright worn edges, scratches and soot. The grey blocks are chunks of broken concrete with rough broken faces. Cracked wet concrete floor. Ruined dark industrial hall with stained, cracked concrete walls and steel roof girders, cold blue floodlight from above through smoke, deep shadows, sharp focus."
RH="The huge four-legged machine keeps its armour plates, cables and spikes, its red-hot glowing front horn and the orange furnace fire in the gaps."
P={'breach':A+"A huge four-legged machine bursts through a concrete wall, half hidden by flying chunks of concrete and dust. "+RH+" An old parked rusty red military truck with a boxy steel body stands on the right."+Z,
 'standoff':A+"In front on the right a black spiked four-legged machine with red glowing seams stands with its head lowered. Far behind, a second huge machine with a red-hot horn stands in a jagged hole in the end wall."+Z,
 'chase':A+RH+" It charges at full speed. Behind it a broken concrete wall with a jagged hole, a few small fires far away."+Z,
 'dodge':A+"Two machines: on the left a huge heavy one with a red-hot glowing front horn and orange furnace fire in its gaps, on the right a black spiked one with blade-like steel plates on its back and tail and small red glowing seams. Keep both exactly as they are, all legs and paws as in the render."+Z,
 'crash':A+"The huge machine crashes through a concrete wall and two tall steel columns that bend and fall, chunks of concrete fly toward the camera. "+RH+Z}
FI="Finish this half-done film frame as one real 35mm film frame from a live action blockbuster. Keep every finished area exactly as it is: same machines, same black steel plates, same bolts, same glow, same walls, same cold blue light and smoke, same colours. Some areas are still a smooth grey unfinished 3D render: give them the same worn, real materials and light as the finished areas next to them. Do not change the shape, pose, size or position of anything, add nothing, same camera, sharp focus."
FP="Finish this half-done film frame as one real 35mm film frame. A concrete wall is just breaking: cracks, chunks of concrete and dust burst out of its middle. Keep every finished area exactly as it is: same stained wall, same rusty truck, same dark puddle, same cold blue light. The smooth grey chunks become rough broken concrete. Do not change the shape or position of anything, add nothing, sharp focus."
sch=FlowMatchEulerDiscreteScheduler.from_pretrained(d,subfolder='scheduler'); vae=AutoencoderKLFlux2.from_pretrained(d,subfolder='vae',torch_dtype=B)
def emb():
    if os.path.exists(FN+'emb.pt'): return torch.load(FN+'emb.pt')
    tk=AutoTokenizer.from_pretrained('/root/zi/tokenizer')
    if not tk.chat_template: tk.chat_template=open(d+'/tokenizer/chat_template.jinja').read()
    te=Qwen3ForCausalLM.from_pretrained('/root/zi/text_encoder',dtype=B); p=Flux2KleinPipeline(scheduler=sch,vae=vae,text_encoder=te,tokenizer=tk,transformer=None,is_distilled=True)
    with torch.inference_mode(): E={k:p.encode_prompt(prompt=v,device='cpu')[0].clone() for k,v in {**P,'fin':FI,'pud':FP}.items()}
    torch.save(E,FN+'emb.pt'); return E
E=emb(); gc.collect(); pipe=Flux2KleinPipeline(scheduler=sch,vae=vae,text_encoder=None,tokenizer=None,transformer=Flux2Transformer2DModel.from_pretrained(d,subfolder='transformer',torch_dtype=B),is_distilled=True)
def paint(src,e,out,seed=4):
    t=time.time()
    with torch.inference_mode(): o=pipe(image=[Image.open(src).convert('RGB').resize((1024,576))],prompt_embeds=E[e],width=1024,height=576,num_inference_steps=4,guidance_scale=1.,generator=torch.Generator().manual_seed(seed)).images[0]
    o.save(out); print(out,round(time.time()-t),flush=True)
def wait(*p):
    while not all(os.path.exists(q) for q in p): time.sleep(3)
sh=lambda f:next(s for s,k in KEYS.items() if f in k)
only=sys.argv[1:]; todo=[(None,MID[s]) for s in KEYS if s!='puddle']+[q for l in sorted(LV) for q in LV[l]]
for a,f in todo:
    s=sh(f)
    if (only and s not in only) or os.path.exists(f'{FN}key{f}.png'): continue
    wait(f'{FN}tex/{f:04d}.npz'); time.sleep(1)
    if a is None:
        subprocess.run([PY,'picn.py',str(f)],check=True); paint(f'{FN}t{f:04d}.png',s,f'{FN}n{f}.png'); os.system(f'cp {FN}n{f}.png {FN}key{f}.png'); continue
    wait(f'{FN}pos/k{a}_{f:04d}.npz',f'{FN}pos/k{a}_{a:04d}.npz',f'{FN}pos/k{f}_{f:04d}.npz',f'{FN}key{a}.png'); time.sleep(1)
    subprocess.run([PY,'mk.py','in',str(a),str(f)],check=True); paint(f'{FN}i{f}.png','pud' if s=='puddle' else 'fin',f'{FN}n{f}.png'); subprocess.run([PY,'mk.py','out',str(a),str(f)],check=True)
    if s!='puddle': subprocess.run([PY,'patch2.py',str(a),str(f)])
print('PAINTDONE')
