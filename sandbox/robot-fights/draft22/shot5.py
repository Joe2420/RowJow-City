"""test B. OUT W SPP f..: the broken panel in the real hall's light. pB.npz from physB.py"""
import sys,os; sys.path[:0]=[os.path.expanduser('~/f2/t3')]
import bpy,math,time,numpy as np,cv2
from mathutils import Matrix,Quaternion,Vector
from pos import rd; from light import *; import robo,ram; import frac
from ram import WY,TH,HITF
A=sys.argv; OUT,WD,SPP=A[1],int(A[2]),int(A[3]); FS=list(map(int,A[4:])); os.makedirs(OUT,exist_ok=True); PBF=os.environ.get('PB','/root/hd/p6.npz')
import frac3
Z_=np.load(PBF,allow_pickle=True); PO=Z_['pose']; PIE=Z_['pie']; J=Z_['J']; BARS=[b for b in Z_['bars'] if b is not None]; PSEED=Z_['P']; Z0=.3; X0,X1,Z1=-3.1,2.75,4.05
CAM=dict(p=(.9,1.0,1.55),yaw=-2.9,pit=2.0,fov=float(os.environ.get('FOV','31')))
def setcam(co): co.location=CAM['p']; co.rotation_mode='XYZ'; co.rotation_euler=(math.radians(90+CAM['pit']),0,-math.radians(CAM['yaw'])); co.data.angle=math.radians(CAM['fov'])
def Rq(q): return np.array(Quaternion(q.tolist()).to_matrix())
def chips():
    """small splinters born where a joint opens, thrown with the pieces they come from, then falling, bouncing once or twice and lying still"""
    g=np.random.default_rng(8); C=[]
    for a,b,k_,x,y,z in J:
        if k_: continue
        a,b=int(a),int(b); d=np.linalg.norm(PO[:,a,:3]-PO[:,b,:3],axis=1); k=np.flatnonzero(np.abs(d-d[0])>.012)
        if not len(k): continue
        f=int(k[0]); 
        if f>len(PO)-2: continue
        va,vb=[(PO[f+1,i,:3]-PO[f,i,:3])*24 for i in(a,b)]; p0=(PO[f,a,:3]+PO[f,b,:3])/2
        for _ in range(g.integers(2,6)):
            s=.0045*g.random()**-.62; q=g.random(); v=va*q+vb*(1-q); sp=np.linalg.norm(v); v=v*g.uniform(.5,1.15)+g.normal(0,1,3)*(.35+.16*sp)*[1,1,.9]; p=p0+g.normal(0,.05,3)*[1,.6,1]; C.append((f+g.random(),p,v,min(s,.055)))
    n=len(C); T=len(PO); out=np.full((T,n,3),np.nan,np.float32); Q=np.zeros((T,n,4),np.float32); Q[...,0]=1
    for i,(f,p,v,s) in enumerate(C):
        p=p.copy(); v=v.copy(); sub=6; dt=1/24/sub; rest=False; q=Quaternion(g.normal(0,1,4).tolist()).normalized(); w=g.normal(0,1,3)*min(26,2.2*np.linalg.norm(v)+4)*min(1.,.02/s)**.4; drag=min(.9,.0035/s)
        for k in range(int(np.ceil(f)),T):
            for _ in range(sub):
                if rest: break
                v[2]-=9.81*dt; v*=1-drag*dt*np.linalg.norm(v)**.5; p+=v*dt; q=Quaternion(Vector(w.tolist()).normalized(),float(np.linalg.norm(w)*dt))@q; gz=(.2 if (p[1]>14.6 and p[0]>-3.6) else 0.)+s*.45
                if p[2]<gz:
                    p[2]=gz; v[2]=-v[2]*g.uniform(.10,.30); v[:2]*=g.uniform(.5,.8); w=w*g.uniform(.3,.7)+np.array([-v[1],v[0],0])/max(s,.01)*.35
                    if abs(v[2])<.3 and np.hypot(*v[:2])<.2: rest=True
            out[k,i]=p; Q[k,i]=q
    return (out,Q),np.array([c[3] for c in C]),n
def scene(w,spp):
    from mat3 import pbr
    bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection; pm=hall_light(coll)
    for n in [o.name for o in coll.objects if o.name in('n1',) or o.name.startswith('kerb')]: bpy.data.objects.remove(bpy.data.objects[n])
    def em(name,p): o=quad(name,p,coll); o.data.materials.append(pm); o.visible_camera=False; return o
    y=WY; em('nL',[(-9.2,y,0),(X0,y,0),(X0,y,4.05),(-9.2,y,4.05)]); em('nR',[(X1,y,0),(34,y,0),(34,y,4.05),(X1,y,4.05)]); em('nS',[(X0,y,0),(X1,y,0),(X1,y,Z0),(X0,y,Z0)])
    def flat(name,c,p,vis=False,s=1.):
        m=bpy.data.materials.new(name); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); e=t.nodes.new('ShaderNodeEmission'); e.inputs[0].default_value=(*c,1); e.inputs[1].default_value=s; u=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(e.outputs[0],u.inputs[0]); o=quad(name,p,coll); o.data.materials.append(m); o.visible_camera=vis; return o
    S=float(os.environ.get('SKY','5')); m=bpy.data.materials.new('out'); m.use_nodes=True; t=m.node_tree; t.nodes.clear(); gp=t.nodes.new('ShaderNodeNewGeometry'); q=t.nodes.new('ShaderNodeVectorMath'); q.operation='SUBTRACT'; q.inputs[1].default_value=(.9,8.,1.6); t.links.new(gp.outputs['Position'],q.inputs[0]); r=t.nodes.new('ShaderNodeVectorRotate'); r.rotation_type='Z_AXIS'; r.inputs['Angle'].default_value=math.radians(float(os.environ.get('OROT','170'))); t.links.new(q.outputs[0],r.inputs['Vector']); e=t.nodes.new('ShaderNodeTexEnvironment'); e.image=bpy.data.images.load('/root/hd/outd/abandoned_slipway.hdr'); t.links.new(r.outputs[0],e.inputs[0]); u=t.nodes.new('ShaderNodeEmission'); u.inputs[1].default_value=S; t.links.new(e.outputs[0],u.inputs[0]); lp0=t.nodes.new('ShaderNodeLightPath'); mr=t.nodes.new('ShaderNodeMapRange'); mr.inputs[3].default_value=float(os.environ.get('SKYL','1.0')); mr.inputs[4].default_value=S; t.links.new(lp0.outputs['Is Camera Ray'],mr.inputs[0]); t.links.new(mr.outputs[0],u.inputs[1]); w_=t.nodes.new('ShaderNodeOutputMaterial'); t.links.new(u.outputs[0],w_.inputs[0]); o=quad('sky',[(-60,42,-25),(60,42,-25),(60,42,45),(-60,42,45)],coll); o.data.materials.append(m)
    flat('skyt',(.93,.98,1.06),[(-45,18.5,30),(45,18.5,30),(45,42,30),(-45,42,30)],False,float(os.environ.get('SKYT','.22')))
    def diff(name,c,r=1.):
        m=bpy.data.materials.new(name); m.use_nodes=True; b=m.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(*c,1); b.inputs['Roughness'].default_value=r; b.inputs['Specular IOR Level'].default_value=.1; return m
    hm=bpy.data.materials.new('hold'); hm.use_nodes=True; t=hm.node_tree; t.nodes.clear(); t.links.new(t.nodes.new('ShaderNodeHoldout').outputs[0],t.nodes.new('ShaderNodeOutputMaterial').inputs[0]); yh=WY+.004
    for k,(a,b,c_,d_) in enumerate(((-60,X0,-30,40),(X1,60,-30,40),(X0,X1,-30,Z0),(X0,X1,Z1,40))):
        o=quad('hold%d'%k,[(a,yh,c_),(b,yh,c_),(b,yh,d_),(a,yh,d_)],coll); o.data.materials.append(hm); o.visible_diffuse=o.visible_glossy=o.visible_shadow=o.visible_transmission=o.visible_volume_scatter=False
    hp=pm.copy(); hp.name='holdphoto'; t=hp.node_tree; ou=next(n for n in t.nodes if n.type=='OUTPUT_MATERIAL'); e0=ou.inputs[0].links[0].from_socket; mx=t.nodes.new('ShaderNodeMixShader'); lp=t.nodes.new('ShaderNodeLightPath'); ho=t.nodes.new('ShaderNodeHoldout'); t.links.new(lp.outputs['Is Camera Ray'],mx.inputs[0]); t.links.new(e0,mx.inputs[1]); t.links.new(ho.outputs[0],mx.inputs[2]); t.links.new(mx.outputs[0],ou.inputs[0])
    yd=quad('yard',[(-45,17.55,-.02),(45,17.55,-.02),(45,42,-.02),(-45,42,-.02)],coll); yd.data.materials.append(diff('yard',(.30,.29,.26)))
    g=diff('g',(.36,.35,.33)); G=[]; o=mesh('gnd',[(-40,-60,0),(40,-60,0),(40,14.6,0),(-40,14.6,0),(-3.6,14.6,0),(-3.6,17.3,0),(-40,17.3,0),(-3.6,14.6,.2),(40,14.6,.2),(40,17.3,.2),(-3.6,17.3,.2)],[(0,1,2,3),(3,4,5,6),(4,2,8,7),(7,8,9,10)],coll); o.data.materials.append(g); fl=o
    # steel posts beside the panel and the lintel block light as in the photo
    B,ro,m=robo.make(coll,float(os.environ.get('GLOW','1.1'))); robo.weather(m,float(os.environ.get('RG','1.05')),float(os.environ.get('RD','.12')))
    br=pbr('broken','gravel_concrete',.55,attr='rest',second='granular_concrete',s2=.35,cov=(.42,.6),nz=3.,gain=float(os.environ.get('BRG','1.0')),tint=(1.06,1.,.90),sat=.5,stain=.12,dust=.45,dustc=(.30,.275,.235),grime=0.,bump=2.)
    # painted face: the photo itself, turned into surface colour
    # painted face: surface colour = photo / light that reaches the wall, measured in this scene. At rest it therefore looks exactly like the photo
    fm=bpy.data.materials.new('face'); fm.use_nodes=True; t=fm.node_tree; b=t.nodes['Principled BSDF']; b.inputs['Roughness'].default_value=1.; b.inputs['Specular IOR Level'].default_value=0.; b.inputs['Base Color'].default_value=(.5,.5,.5,1)
    if not os.environ.get('CAL'):
        at=t.nodes.new('ShaderNodeAttribute'); at.attribute_name='rest'; sx=t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(at.outputs['Vector'],sx.inputs[0]); cx=t.nodes.new('ShaderNodeCombineXYZ')
        for k,(q,lo,hi) in enumerate(((0,X0,X1),(2,Z0,Z1))): mr=t.nodes.new('ShaderNodeMapRange'); mr.clamp=False; mr.inputs[1].default_value=lo; mr.inputs[2].default_value=hi; t.links.new(sx.outputs[q],mr.inputs[0]); t.links.new(mr.outputs[0],cx.inputs[k])
        im=t.nodes.new('ShaderNodeTexImage'); im.image=bpy.data.images.load('/root/hd/alb5.hdr'); im.image.colorspace_settings.name='Non-Color'; im.extension='EXTEND'; im.interpolation='Cubic'; t.links.new(cx.outputs[0],im.inputs[0]); dk=t.nodes.new('ShaderNodeVectorMath'); dk.operation='MINIMUM'; t.links.new(im.outputs[0],dk.inputs[0]); cl=float(os.environ.get('ALB','.11')); dk.inputs[1].default_value=(cl*1.04,cl,cl*.93); t.links.new(dk.outputs[0],b.inputs['Base Color']); ex=t.nodes.new('ShaderNodeTexImage'); ex.image=bpy.data.images.load('/root/hd/add5.hdr'); ex.image.colorspace_settings.name='Non-Color'; ex.extension='EXTEND'; t.links.new(cx.outputs[0],ex.inputs[0]); t.links.new(ex.outputs[0],b.inputs['Emission Color']); gn=t.nodes.new('ShaderNodeNewGeometry'); sn=t.nodes.new('ShaderNodeSeparateXYZ'); t.links.new(gn.outputs['True Normal'],sn.inputs[0]); fm_=t.nodes.new('ShaderNodeMapRange'); fm_.inputs[1].default_value=-.97; fm_.inputs[2].default_value=.1; fm_.inputs[3].default_value=1.; fm_.inputs[4].default_value=.22; t.links.new(sn.outputs[1],fm_.inputs[0]); t.links.new(fm_.outputs[0],b.inputs['Emission Strength'])
        at_=t.nodes.new('ShaderNodeAttribute'); at_.attribute_name='rest'; hs=[]   # old paint close up: stains, pits, grit. Average 1, so a stone keeps the brightness it had in the wall
        for sc_,dt_,rg_ in((7.,6.,.6),(60.,8.,.75)):
            n_=t.nodes.new('ShaderNodeTexNoise'); n_.inputs['Scale'].default_value=sc_; n_.inputs['Detail'].default_value=dt_; n_.inputs['Roughness'].default_value=rg_; t.links.new(at_.outputs['Vector'],n_.inputs['Vector']); hs.append(n_)
        def mth(op,x,y,z=None):
            q=t.nodes.new('ShaderNodeMath'); q.operation=op
            for i_,v_ in enumerate((x,y,z)):
                if v_ is None: continue
                if isinstance(v_,(int,float)): q.inputs[i_].default_value=v_
                else: t.links.new(v_,q.inputs[i_])
            return q.outputs[0]
        pit=mth('MULTIPLY',mth('MAXIMUM',mth('SUBTRACT',.40,hs[1].outputs[0]),0.),-4.5)
        k_=mth('ADD',mth('ADD',mth('MULTIPLY_ADD',hs[0].outputs[0],1.5,-.75),mth('MULTIPLY_ADD',hs[1].outputs[0],1.1,-.55)),mth('ADD',1.06,pit)); k_=mth('MAXIMUM',k_,.25)
        def mul(src,dst):
            q=t.nodes.new('ShaderNodeVectorMath'); q.operation='SCALE'; t.links.new(src,q.inputs[0]); t.links.new(k_,q.inputs['Scale']); t.links.new(q.outputs[0],dst)
        mul(dk.outputs[0],b.inputs['Base Color']); mul(ex.outputs[0],b.inputs['Emission Color'])
        bp=t.nodes.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=.6; bp.inputs['Distance'].default_value=.006; t.links.new(hs[1].outputs[0],bp.inputs['Height']); t.links.new(bp.outputs[0],b.inputs['Normal'])   # no real wall is whiter than this; the rest of the photo's brightness is kept as it is
    CE=[]; RIM=[]; bk=diff('back',(.27,.26,.24))
    CC,_=frac3.cells(PSEED,X0,X1,TH,Z1-Z0); vf=np.abs(PO[-1,:,:3]-PO[0,:,:3]).max(1)>.002
    for i,p in enumerate(PIE):
        v,f,mi,rim=frac3.mesh(CC[i],TH,.022 if vf[i] else .06,X0,X1,Z1-Z0); w=v+[0,WY,Z0]; me=bpy.data.meshes.new('c%d'%i); me.from_pydata((w-p['loc']).tolist(),[],f); [me.materials.append(q) for q in(fm,br,br)]; me.attributes.new('rim','FLOAT','POINT').data.foreach_set('value',np.full(len(v),.2,np.float32)); RIM.append(((w-p['loc']).astype(np.float32),*rim)); me.polygons.foreach_set('material_index',np.asarray(mi,np.int32)); me.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',w.astype(np.float32).ravel()); me.update(); o=bpy.data.objects.new('c%d'%i,me); coll.objects.link(o); o.rotation_mode='QUATERNION'; o.pass_index=i+1; CE.append(o)
    # along the cracks the paint is gone and the bare concrete shows
    t=fm.node_tree; N_,L_=t.nodes,t.links; o_=next(n for n in N_ if n.type=='OUTPUT_MATERIAL'); fs=o_.inputs[0].links[0].from_socket
    if not os.environ.get('CAL'):
        bc=N_.new('ShaderNodeBsdfDiffuse'); bc.inputs[0].default_value=(.30,.28,.24,1); im=N_.new('ShaderNodeTexNoise'); im.inputs['Scale'].default_value=38; im.inputs['Detail'].default_value=8; im.inputs['Roughness'].default_value=.7; ra=N_.new('ShaderNodeAttribute'); ra.attribute_name='rest'; L_.new(ra.outputs['Vector'],im.inputs['Vector']); cm=N_.new('ShaderNodeMapRange'); cm.data_type='FLOAT_VECTOR'; cm.inputs[7].default_value=(.3,)*3; cm.inputs[8].default_value=(.7,)*3; cm.inputs[9].default_value=(.13,.12,.10); cm.inputs[10].default_value=(.44,.42,.37); L_.new(im.outputs[0],cm.inputs[6]); L_.new(cm.outputs[1],bc.inputs[0])
        bp=N_.new('ShaderNodeBump'); bp.inputs['Strength'].default_value=1.; bp.inputs['Distance'].default_value=.012; L_.new(im.outputs[0],bp.inputs['Height']); L_.new(bp.outputs[0],bc.inputs['Normal'])
        nz=N_.new('ShaderNodeTexNoise'); nz.inputs['Scale'].default_value=55; nz.inputs['Detail'].default_value=9; nz.inputs['Roughness'].default_value=.72; L_.new(ra.outputs['Vector'],nz.inputs['Vector']); b2=N_.new('ShaderNodeBump'); b2.inputs['Strength'].default_value=.55; b2.inputs['Distance'].default_value=.008; L_.new(nz.outputs[0],b2.inputs['Height']); L_.new(b2.outputs[0],N_['Principled BSDF'].inputs['Normal'])
        rm_=N_.new('ShaderNodeAttribute'); rm_.attribute_name='rim'; ad=N_.new('ShaderNodeMath'); ad.operation='MULTIPLY_ADD'; L_.new(im.outputs[0],ad.inputs[0]); ad.inputs[1].default_value=-.050; L_.new(rm_.outputs['Fac'],ad.inputs[2]); mp=N_.new('ShaderNodeMapRange'); mp.inputs[1].default_value=-.016; mp.inputs[2].default_value=-.011; mp.inputs[3].default_value=1.; mp.inputs[4].default_value=0.; L_.new(ad.outputs[0],mp.inputs[0]); mx=N_.new('ShaderNodeMixShader'); L_.new(mp.outputs[0],mx.inputs[0]); L_.new(fs,mx.inputs[1]); L_.new(bc.outputs[0],mx.inputs[2]); L_.new(mx.outputs[0],o_.inputs[0])
    # reinforcement
    rm=bpy.data.materials.new('bar'); rm.use_nodes=True; b=rm.node_tree.nodes['Principled BSDF']; b.inputs['Base Color'].default_value=(.085,.045,.03,1); b.inputs['Metallic'].default_value=.4; b.inputs['Roughness'].default_value=.75; ms=bpy.data.meshes.new('bars'); bo=bpy.data.objects.new('bars',ms); ms.materials.append(rm); coll.objects.link(bo); bo.pass_index=1900
    (CP,CQ),CS,nc=chips(); print('chips',nc,flush=True); gg=np.random.default_rng(2); proto=[]
    from scipy.spatial import ConvexHull
    for k in range(6):
        p=gg.normal(0,1,(14,3)); p=p/np.abs(p).max(1,keepdims=True)*gg.uniform(.6,1,(14,1))*[1,.8,.55]; proto.append((p,ConvexHull(p)))
    V=[];F=[];own=[]; n=0
    for i in range(nc):
        p,h=proto[i%6]; V.append(p*CS[i]); F+=[tuple(int(q)+n for q in s) for s in h.simplices]; own+=[i]*len(p); n+=len(p)
    V=np.concatenate(V); own=np.array(own); me=bpy.data.meshes.new('chips'); me.from_pydata(V.tolist(),[],F); me.materials.append(br); me.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',(V+own[:,None]*.13).astype(np.float32).ravel()); co_=bpy.data.objects.new('chips',me); coll.objects.link(co_); co_.pass_index=1901
    c=bpy.data.cameras.new('c'); co=bpy.data.objects.new('c',c); coll.objects.link(co); sc.camera=co; setcam(co)
    sc.render.engine='CYCLES'; cy=sc.cycles; cy.device='CPU'; cy.samples=spp; cy.use_denoising=True; cy.max_bounces=5; cy.diffuse_bounces=3; cy.glossy_bounces=3; cy.use_adaptive_sampling=False; cy.sample_clamp_indirect=3.; sc.render.film_transparent=True; sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.render.resolution_percentage=100; sc.render.use_persistent_data=True; sc.render.use_motion_blur=True; sc.render.motion_blur_shutter=.45; sc.render.motion_blur_position='START'; sc.render.fps=24; bpy.context.preferences.edit.keyframe_new_interpolation_type='LINEAR'
    if os.environ.get('TH'): sc.render.threads_mode='FIXED'; sc.render.threads=int(os.environ['TH'])
    vl=sc.view_layers[0]; vl.use_pass_position=True; vl.use_pass_z=True; vl.use_pass_object_index=True; sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; sc.render.image_settings.color_depth='32'
    return dict(RIM=RIM,fm=fm,hp=hp,sc=sc,CE=CE,B=B,ro=ro,fl=fl,co=co,bars=ms,chips=(me,V,own,CP,CQ),vis=[o for o in coll.objects if o.type=='MESH' and o.visible_camera and o is not fl])
def tube(pts,r,V,F):
    n=len(V); pts=np.asarray(pts); T=np.gradient(pts,axis=0); T/=np.linalg.norm(T,axis=1,keepdims=True)+1e-9
    for p,t in zip(pts,T):
        a=np.cross(t,(0,0,1)) if abs(t[2])<.9 else np.cross(t,(1,0,0)); a/=np.linalg.norm(a); b=np.cross(t,a); V.extend([p+r*(a*np.cos(q)+b*np.sin(q)) for q in np.arange(6)*np.pi/3])
    for i in range(len(pts)-1): F.extend([(n+i*6+k,n+i*6+(k+1)%6,n+i*6+6+(k+1)%6,n+i*6+6+k) for k in range(6)])
def bars(ms,f):
    V=[];F=[]
    for pt,own in BARS:
        q=pt.copy(); 
        if np.abs(PO[f,np.unique(own),:3]-PO[0,np.unique(own),:3]).max()<.004: continue
        for i in np.unique(own): k=own==i; q[k]=PO[f,i,:3]+(pt[k]-PIE[i]['loc'])@Rq(PO[f,i,3:]).T
        g_=np.linalg.norm(np.diff(q,axis=0),axis=1); cut=np.flatnonzero(g_>.20); 
        for u in np.split(np.arange(len(q)),cut+1):
            if len(u)<3: continue
            w=q[u]; L=np.r_[0,np.cumsum(np.linalg.norm(np.diff(w,axis=0),axis=1))]; n=max(3,int(L[-1]/.02)); t=np.linspace(0,L[-1],n); w=np.stack([np.interp(t,L,w[:,k]) for k in range(3)],1)
            for _ in range(5): w[1:-1]=.5*w[1:-1]+.25*(w[2:]+w[:-2])   # steel bends in a curve
            tube(w,.007,V,F)
    ms.clear_geometry()
    if V: ms.from_pydata([tuple(v) for v in V],[],F); ms.polygons.foreach_set('use_smooth',np.ones(len(F),bool)); ms.update()
def vel(me,d):
    a=me.attributes.get('velocity') or me.attributes.new('velocity','FLOAT_VECTOR','POINT'); a.data.foreach_set('vector',(d*24).astype(np.float32).ravel()); me.update()
OP={}
def opened(i,j,f):
    """0..1: how far the crack between two stones has opened, never closes again"""
    k=(min(i,j),max(i,j))
    if k not in OP:
        a,b=k; m=(PIE[a]['loc']+PIE[b]['loc'])/2; pa=PO[:,a,:3]+np.array([Rq(q)@(m-PIE[a]['loc']) for q in PO[:,a,3:]]); pb=PO[:,b,:3]+np.array([Rq(q)@(m-PIE[b]['loc']) for q in PO[:,b,3:]]); OP[k]=np.maximum.accumulate(np.clip((np.linalg.norm(pa-pb,axis=1)-.006)/.03,0,1))
    return OP[k][f]
LAST={}
def rims(S,f):
    for i,(v0,rim,cut,nb) in enumerate(S['RIM']):
        u=[int(n) for n in np.unique(nb) if n>=0]
        if not u: continue
        o={n:opened(i,n,f) for n in u}; key=tuple(round(float(x),3) for x in o.values())
        if LAST.get(i,(0.,)*len(u))==key: continue
        LAST[i]=key; w=np.zeros(len(nb),np.float32)
        for n in u: w[nb==n]=o[n]
        v=v0.copy(); v[:,1]+=cut*w; me=S['CE'][i].data; me.vertices.foreach_set('co',v.ravel()); me.attributes['rim'].data.foreach_set('value',np.where(nb>=0,rim*w+.2*(1-w)*(w<1)+0*rim,.2).astype(np.float32)); me.update()
def cpos(S,f):
    me,V,own,CP,CQ=S['chips']; c=np.nan_to_num(CP[f],nan=-50.); q=CQ[f][own]; u=q[:,1:]; w=q[:,:1]; t=2*np.cross(u,V); return V+w*t+np.cross(u,t)+c[own]
def put(S,f):
    N=len(PO)-1; f=min(f,N); g=min(f+1,N); mv=np.abs(PO[g]-PO[f]).max(1)>1e-5; S['sc'].frame_set(f)
    for i,o in enumerate(S['CE']):
        if o.animation_data: o.animation_data_clear()
        if mv[i]:
            for t,q in((g if g>f else f+1,g),(f,f)): o.location=PO[q,i,:3]; o.rotation_quaternion=PO[q,i,3:]*(1 if PO[q,i,3:]@PO[f,i,3:]>0 else -1); o.keyframe_insert('location',frame=t); o.keyframe_insert('rotation_quaternion',frame=t)
        else: o.location=PO[f,i,:3]; o.rotation_quaternion=PO[f,i,3:]
    rims(S,f)
    a,b=[robo.at(S['B'],ram.pose(q)) for q in(f,f+1)]; robo.setv(S['ro'].data,a); vel(S['ro'].data,b-a); bars(S['bars'],f); me=S['chips'][0]; c=cpos(S,f); d=cpos(S,g)-c; d[np.abs(d).max(1)>3]=0; robo.setv(me,c); vel(me,d); S['sc'].frame_set(f)
def shoot(sc,p): sc.render.filepath=p; bpy.ops.render.render(write_still=True); d=rd(p); os.remove(p); return d
if __name__=='__main__':
    S=scene(WD,SPP); sc=S['sc']
    if os.environ.get('KEYS'):   # B:frame:... = a painted view of this shot, C:frame:... = one of the walk
        K=[]
        for k in os.environ['KEYS'].split(','):
            q=k.split(':'); f=int(q[1]); co=S['co']
            if q[0]=='B': setcam(co); P=ram.pose(f)
            else:
                import walk,types; src=open('shotC.py').read(); ns={'np':np,'math':math,'ss':walk.ss}; a=src.index('def camC0'); exec(src[a:src.index('def scene')],ns); p,y,pi,r,fv=ns['camC0'](f); co.location=p; co.rotation_euler=(math.radians(90+pi),math.radians(r),-math.radians(y)); co.data.angle=math.radians(fv); P=walk.pose(f)
            bpy.context.view_layer.update(); M=np.array(co.matrix_world); K.append((q[2],robo.at(S['B'],P),M[:3,3],M[:3,:3],co.data.angle,2048,int(q[4]),int(q[5]),int(q[6]),np.load(q[3])['z'],1.))
        robo.finish(S['B'],S['ro'],S['ro'].data.materials[0],K); setcam(co)
    tmp=f'/tmp/b{os.getpid()}.exr'; g=lambda d:np.stack([d['Combined.'+c] for c in 'RGB'],-1).astype(np.float16)
    for f in FS:
        if os.path.exists(f'{OUT}/{f:04d}.npz'): continue
        t0=time.time(); sc.cycles.seed=f; put(S,f); S['fl'].visible_camera=False
        for o in S['vis']: o.visible_camera=True
        sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.cycles.samples=SPP; a=shoot(sc,tmp); t1=time.time()
        S['fl'].visible_camera=True
        for o in S['vis']: o.visible_camera=False
        sc.cycles.samples=max(16,SPP//2) if f else 64; sc.render.resolution_x=WD//2; sc.render.resolution_y=WD*9//32; b=shoot(sc,tmp)
        np.savez(f'{OUT}/{f:04d}.npz',rob=g(a),al=a['Combined.A'].astype(np.float16),i=a['Object Index.X'].astype(np.uint16),py=a['Position.Y'].astype(np.float32),z=a[next(k for k in a if k.startswith('Depth'))].astype(np.float32),sh=g(b)); print('F',f,round(t1-t0,1),round(time.time()-t1,1),flush=True)
