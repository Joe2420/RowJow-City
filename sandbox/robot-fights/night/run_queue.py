# Renders jobs.json on the local ComfyUI (FLUX.2 klein 4B). Usage: python run_queue.py jobs.json out_dir HH:MM(stop time, local)
import json,sys,time,urllib.request,urllib.parse,os,datetime,uuid
C=os.environ.get('COMFY','http://127.0.0.1:8188')
def req(p,d=None):
    r=urllib.request.Request(C+p,data=json.dumps(d).encode() if d is not None else None,headers={'Content-Type':'application/json'})
    b=urllib.request.urlopen(r,timeout=60).read();return json.loads(b) if b.strip() else {}
def upload(f):
    b=uuid.uuid4().hex;n='rf_'+os.path.basename(f);body=(f'--{b}\r\nContent-Disposition: form-data; name="image"; filename="{n}"\r\nContent-Type: image/png\r\n\r\n').encode()+open(f,'rb').read()+(f'\r\n--{b}\r\nContent-Disposition: form-data; name="overwrite"\r\n\r\ntrue\r\n--{b}--\r\n').encode()
    urllib.request.urlopen(urllib.request.Request(C+'/upload/image',data=body,headers={'Content-Type':'multipart/form-data; boundary='+b}),timeout=60).read();return n
def graph(j,refs):
    n=lambda c,**i:{'class_type':c,'inputs':i}
    g={'u':n('UNETLoader',unet_name='flux-2-klein-4b-fp8.safetensors',weight_dtype='default'),'c':n('CLIPLoader',clip_name=CLIP,type='flux2'),'v':n('VAELoader',vae_name='flux2-vae.safetensors'),
       'p':n('CLIPTextEncode',text=j['prompt'],clip=['c',0]),'l':n('EmptyFlux2LatentImage',width=j['w'],height=j['h'],batch_size=1),'s':n('Flux2Scheduler',steps=j.get('steps',4),width=j['w'],height=j['h']),
       'k':n('KSamplerSelect',sampler_name='euler'),'n':n('RandomNoise',noise_seed=j['seed'])}
    cond=['p',0]
    for i,f in enumerate(j.get('refs',[])):
        g[f'i{i}']=n('LoadImage',image=refs[f]);g[f'z{i}']=n('ImageScaleToTotalPixels',image=[f'i{i}',0],upscale_method='area',megapixels=(j.get('mp') or [.5]*9)[i],resolution_steps=16);g[f'e{i}']=n('VAEEncode',pixels=[f'z{i}',0],vae=['v',0]);g[f'r{i}']=n('ReferenceLatent',conditioning=cond,latent=[f'e{i}',0]);cond=[f'r{i}',0]
    g['g']=n('BasicGuider',model=['u',0],conditioning=cond);g['a']=n('SamplerCustomAdvanced',noise=['n',0],guider=['g',0],sampler=['k',0],sigmas=['s',0],latent_image=['l',0]);g['d']=n('VAEDecode',samples=['a',0],vae=['v',0]);g['o']=n('SaveImage',images=['d',0],filename_prefix='robotfight/'+j['name']);return g
clips=req('/object_info/CLIPLoader')['CLIPLoader']['input']['required']['clip_name'][0]
clips=clips if isinstance(clips,list) else req('/object_info/CLIPLoader')['CLIPLoader']['input']['required']['clip_name'][1]['options']
CLIP=[c for c in clips if 'qwen' in c.lower() and '4b' in c.lower()][0]
J=json.load(open(sys.argv[1],encoding='utf8'));out=sys.argv[2];os.makedirs(out,exist_ok=True)
now=datetime.datetime.now();h,m=map(int,sys.argv[3].split(':'));stop=now.replace(hour=h,minute=m,second=0)
if stop<now:stop+=datetime.timedelta(days=1)
refs={f:upload(f) for j in J for f in j.get('refs',[])};last=60
for j in J:
    f=os.path.join(out,j['name']+'.png')
    if os.path.exists(f):continue
    if datetime.datetime.now()+datetime.timedelta(seconds=last*1.2)>stop:print('stop time reached');break
    t=time.time();pid=req('/prompt',{'prompt':graph(j,refs)})['prompt_id']
    while True:
        time.sleep(1);q=req('/history/'+pid)
        if pid in q and q[pid].get('status',{}).get('completed') is not None:break
        if datetime.datetime.now()>stop:req('/interrupt',{});print('interrupted at stop time');break
    im=[x for o in q.get(pid,{}).get('outputs',{}).values() for x in o.get('images',[])]
    if not im:print('FAILED',j['name'],json.dumps(q.get(pid,{}).get('status',{}))[:1500]);continue
    open(f,'wb').write(urllib.request.urlopen(C+'/view?'+urllib.parse.urlencode(im[0])).read());last=time.time()-t;print(j['name'],round(last),'s',flush=True)
req('/free',{'unload_models':True,'free_memory':True});print('models unloaded')
