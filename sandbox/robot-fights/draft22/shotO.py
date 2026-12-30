"""the puddle opening in the real hall. OUT W SPP f..  (film frames)"""
import sys; import shotB as SB, water as WA
from shotB import *
CAMO=lambda f:dict(p=(.10+.0006*f,-.55+.0045*f,.62),yaw=-.6,pit=.4,fov=42.)
def cam(co,f): c=CAMO(f); SB.CAM.clear(); SB.CAM.update(c); setcam(co)
if __name__=='__main__':
    S=scene(WD,SPP); sc=S['sc']; coll=sc.collection; tmp=f'/tmp/o{os.getpid()}.exr'; g=lambda d:np.stack([d['Combined.'+c] for c in 'RGB'],-1).astype(np.float16)
    # mirrored picture uses the full-size photo
    m=bpy.data.materials['photo']; 
    for m in(bpy.data.materials['photo'],bpy.data.materials['holdphoto']):
        t=m.node_tree; e=next(n for n in t.nodes if n.type=='TEX_ENVIRONMENT'); em=next(n for n in t.nodes if n.type=='EMISSION'); e2=t.nodes.new('ShaderNodeTexEnvironment'); e2.image=bpy.data.images.load('/root/hd/old_bus_depot_8k.hdr',check_existing=True); t.links.new(e.inputs[0].links[0].from_socket,e2.inputs[0]); lp=t.nodes.new('ShaderNodeLightPath'); mx=t.nodes.new('ShaderNodeMix'); mx.data_type='RGBA'; t.links.new(lp.outputs['Is Glossy Ray'],mx.inputs[0]); t.links.new(e.outputs[0],mx.inputs[6]); t.links.new(e2.outputs[0],mx.inputs[7]); t.links.new(mx.outputs[2],em.inputs[0])
    nx,ny=470,520; X,Y=np.meshgrid(np.linspace(WA.X0,WA.X1,nx),np.linspace(WA.Y0,WA.Y1,ny)); i=np.arange(nx*ny).reshape(ny,nx); F=np.stack([i[:-1,:-1],i[:-1,1:],i[1:,1:],i[1:,:-1]],-1).reshape(-1,4); me=bpy.data.meshes.new('water'); me.from_pydata(np.c_[X.ravel(),Y.ravel(),np.zeros(nx*ny)].tolist(),[],F.tolist()); me.polygons.foreach_set('use_smooth',np.ones(len(F),bool)); wo=bpy.data.objects.new('water',me); coll.objects.link(wo)
    m=bpy.data.materials.new('water'); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); b=t.nodes.new('ShaderNodeBsdfAnisotropic'); b.inputs['Roughness'].default_value=.0; b.inputs['Color'].default_value=(1,1,1,1); t.links.new(b.outputs[0],t.nodes.new('ShaderNodeOutputMaterial').inputs[0]); me.materials.append(m); wo.visible_diffuse=wo.visible_glossy=wo.visible_shadow=False
    sk=bpy.data.meshes.new('skin'); so=bpy.data.objects.new('skin',sk); coll.objects.link(so); sk.materials.append(S['hp']); S['vis'].append(so); WAll=[]
    def skin(k):
        k=min(k,len(PO)-1); g_=min(k+1,len(PO)-1); mv=(np.linalg.norm(PO[k,:,:3]-PO[0,:,:3],axis=1)>.006)|(np.linalg.norm(PO[g_,:,:3]-PO[0,:,:3],axis=1)>.006); V=[];F=[]
        for p,q in zip(PIE,mv):
            if q or p['ya']>1e-6: continue
            n=len(V); V+=[(float(a),WY-.02,float(b)+Z0) for a,b in p['poly']]; F.append(tuple(range(n,len(V))))
        sk.clear_geometry(); sk.from_pydata(V,[],F); sk.update()
    for f in FS:
        WO=os.environ.get('WONLY')
        if os.path.exists(f'{OUT}/{f:04d}.npz'): continue
        t0=time.time(); k=max(0,f-WA.OFF); put(S,k); skin(k); quiet=k<26; cam(S['co'],f); S['fl'].visible_camera=False; wo.visible_camera=False; z=WA.height(X,Y,f)+.004; setv=np.c_[X.ravel(),Y.ravel(),z.ravel()]; robo.setv(me,setv)
        for o in S['vis']: o.visible_camera=True
        sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.cycles.samples=1 if quiet else SPP; a=None if WO else shoot(sc,tmp)
        for o in S['vis']: o.visible_camera=False
        wo.visible_camera=True; sc.cycles.samples=SPP; sc.cycles.sample_clamp_indirect=60.; w=shoot(sc,tmp)
        if WO: np.savez(f'{OUT}/{f:04d}.npz',wa=g(w)); wo.visible_camera=False; sc.cycles.sample_clamp_indirect=3.; print('F',f,round(time.time()-t0,1),flush=True); continue
        wo.visible_camera=False; sc.cycles.sample_clamp_indirect=3.
        S['fl'].visible_camera=True; sc.cycles.samples=(1 if quiet else max(16,SPP//2)) if f else 64; sc.render.resolution_x=WD//2; sc.render.resolution_y=WD*9//32; b=shoot(sc,tmp)
        np.savez(f'{OUT}/{f:04d}.npz',rob=g(a),al=a['Combined.A'].astype(np.float16),py=a['Position.Y'].astype(np.float32),z=a[next(k for k in a if k.startswith('Depth'))].astype(np.float32),sh=g(b),wa=g(w),wm=w['Combined.A'].astype(np.float16)); print('F',f,round(time.time()-t0,1),flush=True)
