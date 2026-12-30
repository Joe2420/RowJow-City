"""test C. OUT W SPP f..: Ironhorn lit only by the real hall. pass 1 robot with alpha, pass 2 light reaching the floor with and without the robot"""
import bpy,sys,os,math,time,numpy as np,cv2
from pos import rd; from light import *; import robo; from walk import *; from shotA import put as _p
OUT,WD,SPP=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); FS=list(map(int,sys.argv[4:])); os.makedirs(OUT,exist_ok=True)
GPU=os.environ.get('GPU'); GL=float(os.environ.get('GLOW','.12'))
LOW=os.environ.get('LOW')
def camC(f):
    if not LOW: return camC0(f)
    # low and close to the ground, slowly pushing in while he comes; the same small hand movement
    t=ss((f-120)/112.); s=f/24; j=lambda a,k:a*(math.sin(s*1.1+k)+.5*math.sin(s*2.3+2*k)+.25*math.sin(s*4.1+3*k)); x,y,z,y0,y1,p0,p1,fv=map(float,LOW.split(','))
    return np.array([x+j(.008,1),y-.25*t+j(.008,2),z+j(.006,3)]),y0+(y1-y0)*t+j(.08,4),p0+(p1-p0)*t+j(.06,5),j(.08,6),fv
def camC0(f):
    t=ss(f/239.); s=f/24; j=lambda a,k:a*(math.sin(s*1.1+k)+.5*math.sin(s*2.3+2*k)+.25*math.sin(s*4.1+3*k))
    return np.array([1.5-.7*t+j(.01,1),.4-.5*t+j(.01,2),1.62+j(.01,3)]),192-8*t+j(.09,4),1.3+1.7*ss((f-90)/140.)+j(.07,5),j(.09,6),45.+3.*ss((f-120)/110.)
def scene(w,spp):
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection; hall_light(coll); B,ro,m=robo.make(coll,GL); robo.weather(m,float(os.environ.get("GAIN","2.0")),float(os.environ.get("DUST",".55")))
    fl=quad('gnd',[(-60,-60,0),(60,-60,0),(60,40,0),(-60,40,0)],coll); g=bpy.data.materials.new('g'); g.use_nodes=True; b=g.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.36,.35,.33,1); b.inputs['Roughness'].default_value=1.; b.inputs['Specular IOR Level'].default_value=.0; fl.data.materials.append(g)
    c=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',c); coll.objects.link(co); sc.camera=co; c.clip_start=.05
    sc.render.engine='CYCLES'; cy=sc.cycles; cy.device='CPU'; cy.samples=spp; cy.use_denoising=True; cy.max_bounces=5; cy.diffuse_bounces=3; cy.glossy_bounces=4; cy.use_adaptive_sampling=False; cy.sample_clamp_indirect=3.; cy.sample_clamp_direct=0; sc.render.film_transparent=True; sc.render.resolution_x=w; sc.render.resolution_y=w*9//16; sc.render.resolution_percentage=100; sc.render.use_persistent_data=True
    if os.environ.get('TH'): sc.render.threads_mode='FIXED'; sc.render.threads=int(os.environ['TH'])
    vl=sc.view_layers[0]; vl.use_pass_position=True; vl.use_pass_z=True; sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; sc.render.image_settings.color_depth='16'
    if GPU:
        p=bpy.context.preferences.addons['cycles'].preferences; p.compute_device_type='OPTIX'; p.get_devices(); [setattr(d,'use',d.type=='OPTIX') for d in p.devices]; cy.device='GPU'; pass
    return sc,coll,B,ro,fl,co
def cam(co,f,C=None):
    p,y,pi,r,fov=(C or camC)(f); co.location=p; co.rotation_mode='XYZ'; co.rotation_euler=(math.radians(90+pi),math.radians(r),-math.radians(y)); co.data.angle=math.radians(fov)
def shoot(sc,p): sc.render.filepath=p; bpy.ops.render.render(write_still=True); d=rd(p); os.remove(p); return d
def ebake(sc,ro,fl,co):
    """light on the empty floor, once, seen from straight above"""
    p='/root/hd/E.npy'
    if os.path.exists(p): return
    co.data.type='ORTHO'; co.data.ortho_scale=48; co.location=(0,-10,4.4); co.rotation_euler=(0,0,0); sc.render.resolution_x=sc.render.resolution_y=480; s_=sc.cycles.samples; sc.cycles.samples=256; ro.hide_render=True; fl.visible_camera=True; d=shoot(sc,'/tmp/e.exr'); np.save(p,np.stack([d['Combined.'+c] for c in 'RGB'],-1).astype(np.float32)); ro.hide_render=False; sc.cycles.samples=s_; co.data.type='PERSP'
def border(sc,co,v,pad,floor=False):
    from bpy_extras.object_utils import world_to_camera_view as w2c
    q=v[::60].copy(); 
    if floor: q=np.r_[q*[1,1,0]]; c=q.mean(0); q=c+(q-c)*[1.7,1.7,0]
    bpy.context.view_layer.update(); u=np.array([w2c(sc,co,Vector(p)) for p in q[::4]]); r=sc.render; r.use_border=True; r.use_crop_to_border=False; r.border_min_x=max(0,u[:,0].min()-pad); r.border_max_x=min(1,u[:,0].max()+pad); r.border_min_y=max(0,u[:,1].min()-pad); r.border_max_y=min(1,u[:,1].max()+pad)
from mathutils import Vector
if __name__=='__main__':
    sc,coll,B,ro,fl,co=scene(WD,SPP)
    if os.environ.get('KEYS'):   # KEYS = frame:ratio.png:npz:x0:y0:size[,..], all in a 2048 wide picture
        K=[]
        for k in os.environ['KEYS'].split(','):
            q=k.split(':'); f=int(q[0]); cam(co,f,camC0); bpy.context.view_layer.update(); M=np.array(co.matrix_world); K.append((q[1],robo.at(B,pose(f)),M[:3,3],M[:3,:3],co.data.angle,2048,int(q[3]),int(q[4]),int(q[5]),np.load(q[2])['z'],1.))
        robo.finish(B,ro,ro.data.materials[0],K)
    tmp=f'/tmp/c{os.getpid()}.exr'; ebake(sc,ro,fl,co)
    for f in FS:
        if os.path.exists(f'{OUT}/{f:04d}.npz'): continue
        t0=time.time(); sc.cycles.seed=f; v=robo.at(B,pose(f)); robo.setv(ro.data,v); cam(co,f); g=lambda d:np.stack([d['Combined.'+c] for c in 'RGB'],-1).astype(np.float16)
        sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.cycles.samples=SPP; ro.visible_camera=True; fl.visible_camera=False; border(sc,co,v,.02); a=shoot(sc,tmp); t1=time.time()
        SHD=os.environ.get('SHD')
        if SHD: b0=np.load(f'{SHD}/{f:04d}.npz')['sh']; np.savez(f'{OUT}/{f:04d}.npz',rob=g(a),al=a['Combined.A'].astype(np.float16),sh=b0,z=a[next(k for k in a if k.startswith('Depth'))].astype(np.float32)); print('F',f,round(t1-t0,1),flush=True); continue
        em=ro.data.materials[0].node_tree.nodes['Principled BSDF'].inputs['Emission Strength']; lk=em.links[0].from_socket; tr=ro.data.materials[0].node_tree; tr.links.remove(em.links[0]); em.default_value=0.   # the floor pass is shadow only, the fire is added later
        ro.visible_camera=False; fl.visible_camera=True; sc.cycles.samples=int(os.environ.get('FSPP','64')); sc.render.resolution_x=WD*3//4; sc.render.resolution_y=WD*27//64; border(sc,co,v,.03,True); r_=sc.render; r_.border_min_x=0; r_.border_max_x=1; r_.border_min_y=0; r_.border_max_y=.36; b=shoot(sc,tmp); tr.links.new(lk,em)
        np.savez(f'{OUT}/{f:04d}.npz',rob=g(a),al=a['Combined.A'].astype(np.float16),sh=g(b),z=a['Depth.V' if 'Depth.V' in a else next(k for k in a if k.startswith('Depth'))].astype(np.float32)); print('F',f,round(t1-t0,1),round(time.time()-t1,1),flush=True)
