"""test B. OUT W SPP f..: the broken panel in the real hall's light. pB.npz from physB.py"""
import sys,os; sys.path[:0]=[os.path.expanduser('~/f2/t3')]
import bpy,math,time,numpy as np,cv2
from mathutils import Matrix,Quaternion,Vector
from pos import rd; from light import *; import robo,ram; import frac
from ram import WY,TH,HITF
A=sys.argv; OUT,WD,SPP=A[1],int(A[2]),int(A[3]); FS=list(map(int,A[4:])); os.makedirs(OUT,exist_ok=True); PBF=os.environ.get('PB','/root/hd/pB2.npz')
frac.rough=lambda P:frac.n3(P,.24)*.030+frac.n3(P,.09)*.020+frac.n3(P,.035)*.009
Z_=np.load(PBF,allow_pickle=True); PO=Z_['pose']; PIE=Z_['pie']; J=Z_['J']; Z0=.3; X0,X1,Z1=-3.1,2.75,4.05
CAM=dict(p=(.9,1.0,1.55),yaw=-2.5,pit=1.9,fov=36.)
def setcam(co): co.location=CAM['p']; co.rotation_mode='XYZ'; co.rotation_euler=(math.radians(90+CAM['pit']),0,-math.radians(CAM['yaw'])); co.data.angle=math.radians(CAM['fov'])
def Rq(q): return np.array(Quaternion(q.tolist()).to_matrix())
def chips():
    """small splinters born where a joint opens, thrown with the pieces they come from, then falling, bouncing once or twice and lying still"""
    g=np.random.default_rng(8); C=[]
    for a,b,_,x,y,z in J:
        a,b=int(a),int(b); d=np.linalg.norm(PO[:,a,:3]-PO[:,b,:3],axis=1); k=np.flatnonzero(np.abs(d-d[0])>.012)
        if not len(k): continue
        f=int(k[0]); 
        if f>len(PO)-2: continue
        va,vb=[(PO[f+1,i,:3]-PO[f,i,:3])*24 for i in(a,b)]; p0=(PO[f,a,:3]+PO[f,b,:3])/2
        for _ in range(g.integers(3,9)):
            s=.006*np.exp(abs(g.normal(0,.85))); q=g.random(); v=va*q+vb*(1-q); sp=np.linalg.norm(v); v=v*g.uniform(.5,1.15)+g.normal(0,1,3)*(.35+.16*sp)*[1,1,.9]; p=p0+g.normal(0,.05,3)*[1,.6,1]; C.append((f+g.random(),p,v,min(s,.045)))
    n=len(C); T=len(PO); out=np.full((T,n,3),np.nan); 
    for i,(f,p,v,s) in enumerate(C):
        p=p.copy(); v=v.copy(); t0=f; sub=8; dt=1/24/sub; rest=False
        for k in range(int(np.ceil(f)),T):
            for _ in range(sub):
                if rest: break
                v[2]-=9.81*dt; v*=1-.12*dt; p+=v*dt; gz=(.2 if (p[1]>14.6 and p[0]>-3.6) else 0.)+s*.35
                if p[2]<gz:
                    p[2]=gz; v[2]=-v[2]*g.uniform(.12,.32); v[:2]*=g.uniform(.45,.75)
                    if abs(v[2])<.35 and np.hypot(*v[:2])<.25: rest=True
            out[k,i]=p
    return out,np.array([c[3] for c in C]),n
def scene(w,spp):
    from mat3 import pbr
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection; pm=hall_light(coll)
    for n in [o.name for o in coll.objects if o.name in('n1',) or o.name.startswith('kerb')]: bpy.data.objects.remove(bpy.data.objects[n])
    def em(name,p): o=quad(name,p,coll); o.data.materials.append(pm); o.visible_camera=False; return o
    y=WY; em('nL',[(-9.2,y,0),(X0,y,0),(X0,y,4.05),(-9.2,y,4.05)]); em('nR',[(X1,y,0),(34,y,0),(34,y,4.05),(X1,y,4.05)]); em('nS',[(X0,y,0),(X1,y,0),(X1,y,Z0),(X0,y,Z0)])
    def flat(name,c,p,vis=False,s=1.):
        m=bpy.data.materials.new(name); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); e=t.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value=(*c,1); e.inputs[1].default_value=s; u=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(e.outputs[0],u.inputs[0]); o=quad(name,p,coll); o.data.materials.append(m); o.visible_camera=vis; return o
    S=float(os.environ.get('SKY','20')); m=bpy.data.materials.new('out'); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); gp=t.nodes.new('ShaderNodeNewGeometry'); q=t.nodes.new('ShaderNodeVectorMath'); q.operation='SUBTRACT'; q.inputs[1].default_value=(.9,8.,1.6); t.links.new(gp.outputs['Position'],q.inputs[0]); r=t.nodes.new('ShaderNodeVectorRotate'); r.rotation_type='Z_AXIS'; r.inputs['Angle'].default_value=math.radians(float(os.environ.get('OROT','170'))); t.links.new(q.outputs[0],r.inputs['Vector']); e=t.nodes.new('ShaderNodeTexEnvironment'); e.image=bpy.data.images.load('/root/hd/outd/abandoned_slipway.hdr'); t.links.new(r.outputs[0],e.inputs[0]); u=t.nodes.new('ShaderNodeEmission'); u.inputs[1].default_value=S; t.links.new(e.outputs[0],u.inputs[0]); w_=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(u.outputs[0],w_.inputs[0]); o=quad('sky',[(-60,42,-25),(60,42,-25),(60,42,45),(-60,42,45)],coll); o.data.materials.append(m)
    flat('skyt',(.93,.98,1.06),[(-45,18.5,30),(45,18.5,30),(45,42,30),(-45,42,30)],False,1.6)
    def diff(name,c,r=1.):
        m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Specular IOR Level'].default_value=.1; return m
    hm=bpy.data.materials.new('hold'); hm.use_nodes=True; t=hm.node_tree; t.nodes.clear(); t.links.new(t.nodes.new('ShaderNodeHoldout').outputs[0],t.nodes.new('ShaderNodeOutputMaterial').inputs[0]); yh=WY+.004
    for k,(a,b,c_,d_) in enumerate(((-60,X0,-30,40),(X1,60,-30,40),(X0,X1,-30,Z0),(X0,X1,Z1,40))):
        o=quad('hold%d'%k,[(a,yh,c_),(b,yh,c_),(b,yh,d_),(a,yh,d_)],coll); o.data.materials.append(hm); o.visible_diffuse=o.visible_glossy=o.visible_shadow=o.visible_transmission=o.visible_volume_scatter=False
    hp=pm.copy(); hp.name='holdphoto'; t=hp.node_tree; ou=next(n for n in t.nodes if n.type=='OUTPUT_MATERIAL'); e0=ou.inputs[0].links[0].from_socket; mx=t.nodes.new('ShaderNodeMixShader'); lp=t.nodes.new('ShaderNodeLightPath'); ho=t.nodes.new('ShaderNodeHoldout'); t.links.new(lp.outputs['Is Camera Ray'],mx.inputs[0]); t.links.new(e0,mx.inputs[1]); t.links.new(ho.outputs[0],mx.inputs[2]); t.links.new(mx.outputs[0],ou.inputs[0])
    yd=quad('yard',[(-45,17.55,-.02),(45,17.55,-.02),(45,42,-.02),(-45,42,-.02)],coll); yd.visible_camera=False; yd.data.materials.append(diff('yard',(.30,.29,.26)))
    g=diff('g',(.36,.35,.33)); G=[]; o=mesh('gnd',[(-40,-60,0),(40,-60,0),(40,14.6,0),(-40,14.6,0),(-3.6,14.6,0),(-3.6,17.3,0),(-40,17.3,0),(-3.6,14.6,.2),(40,14.6,.2),(40,17.3,.2),(-3.6,17.3,.2)],[(0,1,2,3),(3,4,5,6),(4,2,8,7),(7,8,9,10)],coll); o.data.materials.append(g); fl=o
    # steel posts beside the panel and the lintel block light as in the photo
    B,ro,m=robo.make(coll,float(os.environ.get('GLOW','.3'))); robo.weather(m,float(os.environ.get('RG','.9')),float(os.environ.get('RD','.8')))
    br=pbr('broken','gravel_concrete',.8,attr='rest',second='granular_concrete',s2=.6,cov=(.42,.6),nz=3.,gain=.72,sat=.45,stain=.25,dust=.25,grime=0.,bump=1.3)
    # painted face: the photo itself, turned into surface colour
    fm=bpy.data.materials.new('face'); fm.use_nodes=True; t=fm.node_tree; b=t.nodes['Principled BSDF']; b.inputs['Roughness'].default_value=.9; b.inputs['Specular IOR Level'].default_value=.15; at=t.nodes.new('ShaderNodeAttribute'); at.attribute_name='rest'; s=t.nodes.new('ShaderNodeVectorMath'); s.operation='SUBTRACT'; s.inputs[1].default_value=(0,0,H); t.links.new(at.outputs['Vector'],s.inputs[0]); r=t.nodes.new('ShaderNodeVectorRotate'); r.rotation_type='Z_AXIS'; r.inputs['Angle'].default_value=ROT; t.links.new(s.outputs[0],r.inputs['Vector']); e=t.nodes.new('ShaderNodeTexEnvironment'); e.image=bpy.data.images.load('/root/hd/old_bus_depot_8k.hdr'); t.links.new(r.outputs[0],e.inputs[0]); oi=t.nodes.new('ShaderNodeObjectInfo'); mu=t.nodes.new('ShaderNodeMix'); mu.data_type='RGBA'; mu.blend_type='MULTIPLY'; mu.clamp_result=False; mu.inputs[0].default_value=1; t.links.new(e.outputs[0],mu.inputs[6]); t.links.new(oi.outputs['Color'],mu.inputs[7]); dk=t.nodes.new('ShaderNodeMix'); dk.data_type='RGBA'; dk.blend_type='DARKEN'; dk.inputs[0].default_value=1; dk.inputs[7].default_value=(.40,.385,.34,1); t.links.new(mu.outputs[2],dk.inputs[6]); t.links.new(dk.outputs[2],b.inputs['Base Color'])
    CE=[]
    for i,p in enumerate(PIE):
        st=.035 if p['ar']<.12 else .055; v,f,mi=frac.solid(p['poly'],p['ya'],p['yb'],X0,X1,Z1-Z0,skin=p['skin'],step=st)
        w=np.c_[v[:,1],WY+v[:,0],v[:,2]+Z0]; f=[tuple(q) for q in f]; me=bpy.data.meshes.new('c%d'%i); me.from_pydata((w-p['loc']).tolist(),[],f); me.materials.append(fm); me.materials.append(br); me.polygons.foreach_set('material_index',np.asarray(mi,np.int32)); me.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',w.astype(np.float32).ravel()); me.update(); me.validate(); o=bpy.data.objects.new('c%d'%i,me); coll.objects.link(o); o.rotation_mode='QUATERNION'; o.pass_index=i+1; k=float(os.environ.get('FACEK','2.4')); o.color=(k,k,k,1); CE.append(o)
    # reinforcement
    rm=bpy.data.materials.new('bar'); rm.use_nodes=True; b=rm.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.085,.045,.03,1); b.inputs['Metallic'].default_value=.4; b.inputs['Roughness'].default_value=.75; ms=bpy.data.meshes.new('bars'); bo=bpy.data.objects.new('bars',ms); ms.materials.append(rm); coll.objects.link(bo); bo.pass_index=1900
    CP,CS,nc=chips(); print('chips',nc,flush=True); gg=np.random.default_rng(2); proto=[]
    from scipy.spatial import ConvexHull
    for k in range(6):
        p=gg.normal(0,1,(14,3)); p=p/np.abs(p).max(1,keepdims=True)*gg.uniform(.6,1,(14,1))*[1,.8,.55]; proto.append((p,ConvexHull(p)))
    V=[];F=[];own=[]; n=0
    for i in range(nc):
        p,h=proto[i%6]; r=np.array(Quaternion(gg.normal(0,1,4).tolist()).normalized().to_matrix()); V.append(p@r.T*CS[i]); F+=[tuple(int(q)+n for q in s) for s in h.simplices]; own+=[i]*len(p); n+=len(p)
    V=np.concatenate(V); own=np.array(own); me=bpy.data.meshes.new('chips'); me.from_pydata(V.tolist(),[],F); me.materials.append(br); me.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',(V+own[:,None]*.13).astype(np.float32).ravel()); co_=bpy.data.objects.new('chips',me); coll.objects.link(co_); co_.pass_index=1901
    c=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',c); coll.objects.link(co); sc.camera=co; setcam(co)
    sc.render.engine='CYCLES'; cy=sc.cycles; cy.device='CPU'; cy.samples=spp; cy.use_denoising=True; cy.max_bounces=5; cy.diffuse_bounces=3; cy.glossy_bounces=3; cy.use_adaptive_sampling=False; cy.sample_clamp_indirect=3.; sc.render.film_transparent=True; sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.render.resolution_percentage=100; sc.render.use_persistent_data=True; sc.render.use_motion_blur=True; sc.render.motion_blur_shutter=.45; sc.render.motion_blur_position='START'; sc.render.fps=24; bpy.context.preferences.edit.keyframe_new_interpolation_type='LINEAR'
    if os.environ.get('TH'): sc.render.threads_mode='FIXED'; sc.render.threads=int(os.environ['TH'])
    vl=sc.view_layers[0]; vl.use_pass_position=True; vl.use_pass_z=True; vl.use_pass_object_index=True; sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; sc.render.image_settings.color_depth='32'
    return dict(fm=fm,hp=hp,sc=sc,CE=CE,B=B,ro=ro,fl=fl,co=co,bars=ms,chips=(me,V,own,CP),vis=[o for o in coll.objects if o.type=='MESH' and o.visible_camera and o is not fl])
def tube(pts,r,V,F):
    n=len(V); pts=np.asarray(pts); T=np.gradient(pts,axis=0); T/=np.linalg.norm(T,axis=1,keepdims=True)+1e-9
    for p,t in zip(pts,T):
        a=np.cross(t,(0,0,1)) if abs(t[2])<.9 else np.cross(t,(1,0,0)); a/=np.linalg.norm(a); b=np.cross(t,a); V.extend([p+r*(a*np.cos(q)+b*np.sin(q)) for q in np.arange(6)*np.pi/3])
    for i in range(len(pts)-1): F.extend([(n+i*6+k,n+i*6+(k+1)%6,n+i*6+6+(k+1)%6,n+i*6+6+k) for k in range(6)])
_g=np.random.default_rng(12); BAR=[(int(a),int(b),np.array([x,WY+TH*_g.uniform(.3,.7),z]),_g.normal(0,1,(2,3)),_g.uniform(.04,.13,2)) for a,b,k,x,y,z in J if k]
def bars(ms,f):
    """a bar runs through both neighbours. while it holds, it bends across the gap; once pulled out, each stone keeps a bent stub"""
    V=[];F=[]
    for a,b,p,nz,ln in BAR:
        ra,rb=Rq(PO[0,a,3:]),Rq(PO[0,b,3:]); la,lb=PIE[a]['loc'],PIE[b]['loc']; u=lb-la; u/=np.linalg.norm(u); Pa,Pb=PO[f,a],PO[f,b]; Ra,Rb=Rq(Pa[3:]),Rq(Pb[3:]); W=lambda P,R,l,x:P[:3]+R@(x-l)
        ea,eb=W(Pa,Ra,la,p),W(Pb,Rb,lb,p); gap=np.linalg.norm(ea-eb)
        if gap<.004: continue
        ia,ib=W(Pa,Ra,la,p-u*.06),W(Pb,Rb,lb,p+u*.06)
        if gap<.16: h=np.linspace(0,1,7)[:,None]; m0,m1=(ea-ia)*2.2,(ib-eb)*2.2; q=(2*h**3-3*h**2+1)*ia+(h**3-2*h**2+h)*m0+(-2*h**3+3*h**2)*ib+(h**3-h**2)*m1; tube(q,.0055,V,F)
        else:
            for P,R,l,s,k in((Pa,Ra,la,1,0),(Pb,Rb,lb,-1,1)): L=ln[k]; q=[p-u*s*.05,p,p+u*s*L*.5+nz[k]*.012,p+u*s*L+nz[k]*.035]; tube([W(P,R,l,x) for x in q],.0055,V,F)
    ms.clear_geometry()
    if V: ms.from_pydata([tuple(v) for v in V],[],F); ms.polygons.foreach_set('use_smooth',np.ones(len(F),bool)); ms.update()
def vel(me,d):
    a=me.attributes.get('velocity') or me.attributes.new('velocity','FLOAT_VECTOR','POINT'); a.data.foreach_set('vector',(d*24).astype(np.float32).ravel()); me.update()
def put(S,f):
    N=len(PO)-1; f=min(f,N); g=min(f+1,N); mv=np.abs(PO[g]-PO[f]).max(1)>1e-5; S['sc'].frame_set(f)
    off=np.linalg.norm(PO[f,:,:3]-PO[0,:,:3],axis=1)>.006
    for i,o in enumerate(S['CE']):
        o.data.materials[0]=S['fm'] if off[i] else S['hp']
        if o.animation_data: o.animation_data_clear()
        if mv[i]:
            for t,q in((g if g>f else f+1,g),(f,f)): o.location=PO[q,i,:3]; o.rotation_quaternion=PO[q,i,3:]*(1 if PO[q,i,3:]@PO[f,i,3:]>0 else -1); o.keyframe_insert('location',frame=t); o.keyframe_insert('rotation_quaternion',frame=t)
        else: o.location=PO[f,i,:3]; o.rotation_quaternion=PO[f,i,3:]
    a,b=[robo.at(S['B'],ram.pose(q)) for q in(f,f+1)]; robo.setv(S['ro'].data,a); vel(S['ro'].data,b-a); bars(S['bars'],f); me,V,own,CP=S['chips']; c=np.nan_to_num(CP[f],nan=-50.); d=np.nan_to_num(CP[g]-CP[f],nan=0.); robo.setv(me,V+c[own]); vel(me,d[own]); S['sc'].frame_set(f)
def shoot(sc,p): sc.render.filepath=p; bpy.ops.render.render(write_still=True); d=rd(p); os.remove(p); return d
if __name__=='__main__':
    S=scene(WD,SPP); sc=S['sc']; tmp=f'/tmp/b{os.getpid()}.exr'; g=lambda d:np.stack([d['Combined.'+c] for c in 'RGB'],-1).astype(np.float16)
    for f in FS:
        if os.path.exists(f'{OUT}/{f:04d}.npz'): continue
        t0=time.time(); put(S,f); S['fl'].visible_camera=False
        for o in S['vis']: o.visible_camera=True
        sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.cycles.samples=SPP; a=shoot(sc,tmp); t1=time.time()
        S['fl'].visible_camera=True
        for o in S['vis']: o.visible_camera=False
        sc.cycles.samples=max(16,SPP//2) if f else 64; sc.render.resolution_x=WD//2; sc.render.resolution_y=WD*9//32; b=shoot(sc,tmp)
        np.savez(f'{OUT}/{f:04d}.npz',rob=g(a),al=a['Combined.A'].astype(np.float16),i=a['Object Index.X'].astype(np.uint16),py=a['Position.Y'].astype(np.float32),z=a[next(k for k in a if k.startswith('Depth'))].astype(np.float32),sh=g(b)); print('F',f,round(t1-t0,1),round(time.time()-t1,1),flush=True)
