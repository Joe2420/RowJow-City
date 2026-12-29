import torch,sys,json,time,gc
from diffusers import Flux2KleinPipeline,Flux2Transformer2DModel,AutoencoderKLFlux2,FlowMatchEulerDiscreteScheduler
from transformers import AutoTokenizer,Qwen3ForCausalLM
from PIL import Image
torch.set_num_threads(4); d='/root/k4'; B=torch.bfloat16
S=" The machine is dry, hard, hammered black steel plate, scratched and dented, with rows of heavy rivets, bolted seams, bright worn edges, soot and rust. Wrinkled forged metal snout. That front horn glows bright red along its whole length. Orange furnace fire only in the narrow gaps behind the cables. Pale broken concrete chunks with rough broken faces. Cold blue floodlight from above through thin smoke, deep shadows, sharp focus."
Q={'t':"Turn this rough 3D render into one real 35mm film frame from a live action blockbuster. Trace it exactly: every outline, plate, ear, horn, cable, leg and block stays at the same place with the same size, same camera, nothing added, nothing removed. A massive armoured iron rhinoceros robot, its head lowered and turned to the left side of the picture, seen half from the side: the red front horn is at the left edge of the head, partly behind a flying concrete block, the dark second horn above it, cables with fire on the right side of the head."+S,
'i':"Finish this half-done film frame as one real 35mm film frame from a live action blockbuster: a massive armoured iron rhinoceros robot, its head lowered and turned to the left side of the picture: the red front horn is at the left edge of the head, partly behind a flying concrete block, the dark second horn above it, cables with fire on the right side of the head. Keep every finished area exactly as it is and give the smooth grey areas the same riveted, scratched, rusty black steel. Every outline, plate, ear, horn, cable, leg and block stays at the same place, nothing added."+S}
import os,numpy as np
EP='/root/fn/hemb.pt'
sch=FlowMatchEulerDiscreteScheduler.from_pretrained(d,subfolder='scheduler'); vae=AutoencoderKLFlux2.from_pretrained(d,subfolder='vae',torch_dtype=B)
if not os.path.exists(EP):
  tk=AutoTokenizer.from_pretrained('/root/zi/tokenizer')
  if not tk.chat_template: tk.chat_template=open(d+'/tokenizer/chat_template.jinja').read()
  te=Qwen3ForCausalLM.from_pretrained('/root/zi/text_encoder',dtype=B); p=Flux2KleinPipeline(scheduler=sch,vae=vae,text_encoder=te,tokenizer=tk,transformer=None,is_distilled=True)
  with torch.inference_mode(): E={k:p.encode_prompt(prompt=v,device='cpu')[0].clone() for k,v in Q.items()}
  torch.save(E,EP); del te,p; gc.collect(); print('text done',flush=True)
E=torch.load(EP)
sch=FlowMatchEulerDiscreteScheduler.from_config(sch.config,use_dynamic_shifting=False,shift=1.0)
pipe=Flux2KleinPipeline(scheduler=sch,vae=vae,text_encoder=None,tokenizer=None,transformer=Flux2Transformer2DModel.from_pretrained(d,subfolder='transformer',torch_dtype=B),is_distilled=True)

for a in sys.argv[1:]:
    k,sd,s0,out,rf=a.split(':'); s0=float(s0); im=Image.open(f'/root/fn/{k}.png').convert('RGB'); g=torch.Generator().manual_seed(int(sd)); t=time.time()
    with torch.inference_mode():
        x=torch.from_numpy(np.asarray(im)).permute(2,0,1)[None].to(B)/127.5-1; l=pipe._encode_vae_image(x,g).float(); l=(1-s0)*l+s0*torch.randn(l.shape,generator=g)
        n=3; o=pipe(image=([Image.open(f'/root/fn/{rf}.png').convert('RGB').crop((300,100,924,451)).resize((768,432))] if rf!='-' else None),prompt_embeds=E['i'],latents=l.to(B),sigmas=[s0,s0*.7,s0*.38],width=1024,height=576,num_inference_steps=n,guidance_scale=1.,generator=g).images[0]
    o.save(f'/root/fn/{out}.png'); print(a,round(time.time()-t),flush=True)
