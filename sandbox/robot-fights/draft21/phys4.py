"""phys4.py A|B : second pass, the small stuff. Slab cells are glued to their neighbours; a joint fails when the impulse on it exceeds the strength of the concrete that connects the two cells. The robots push as moving bodies. Writes pA.npz / pB.npz"""
import bpy,numpy as np,sys,time,os
from mathutils import Matrix,Vector
from chore import *
from frac import *
W_=sys.argv[1]; T0=time.time(); G_=float(os.environ.get('GLUE','1')); FA=(40,240) if W_=='A' else (192,240); SUB=int(os.environ.get('SUBS','24'))
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection; OFF=FA[0]-3; F0,F1=1,FA[1]+1-OFF; sc.frame_start=F0; sc.frame_end=F1; sc.render.fps=24
bpy.ops.rigidbody.world_add(); rw=sc.rigidbody_world; rw.substeps_per_frame=SUB; rw.solver_iterations=30; rw.use_split_impulse=True; rw.point_cache.frame_start=F0; rw.point_cache.frame_end=F1
rwc=bpy.data.collections.new('rb'); rw.collection=rwc; cc=bpy.data.collections.new('rc'); rw.constraints=cc; vl=bpy.context.view_layer
BF=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
def boxv(a,b,c,o=(0,0,0)): return [(o[0]+x*a,o[1]+y*b,o[2]+z*c) for x in(-1,1) for y in(-1,1) for z in(-1,1)]
def body(name,v,f,loc,kind='ACTIVE',shape='CONVEX_HULL',mass=100,trig=None,fr=1.0,rest=.03,rot=None,lay=(0,),ld=.05,ad=.18):
    me=bpy.data.meshes.new(name); me.from_pydata([tuple(map(float,q)) for q in v],[],f); me.update(); o=bpy.data.objects.new(name,me); coll.objects.link(o); o.location=loc; o.rotation_mode='QUATERNION'
    if rot is not None: o.rotation_quaternion=rot
    vl.objects.active=o; rwc.objects.link(o); rb=o.rigid_body; rb.type=kind; rb.collision_shape=shape; rb.mass=mass; rb.friction=fr; rb.restitution=rest; rb.use_margin=True; rb.collision_margin=.004; rb.use_deactivation=False; rb.linear_damping=ld; rb.angular_damping=ad
    for i in range(20): rb.collision_collections[i]=i in lay
    if trig is not None:
        rb.kinematic=True; rb.keyframe_insert('kinematic',frame=1); t=max(2,int(round(trig-OFF))); rb.keyframe_insert('kinematic',frame=t-1); rb.kinematic=False; rb.keyframe_insert('kinematic',frame=t)
    return o
def joint(a,b,p,thr,kind='FIXED',**kw):
    e=bpy.data.objects.new('j',None); e.location=p; coll.objects.link(e); cc.objects.link(e); c=e.rigid_body_constraint
    if c is None: vl.objects.active=e; bpy.ops.rigidbody.constraint_add(type=kind); c=e.rigid_body_constraint
    c.type=kind; c.object1=a; c.object2=b; c.disable_collisions=True
    if thr: c.use_breaking=True; c.breaking_threshold=thr
    for k,v in kw.items(): setattr(c,k,v)
    return e
body('floor',boxv(80,60,1),BF,(0,0,-1),'PASSIVE','BOX',fr=1.0,lay=(0,1))
CUTOFF=1e9; SEEDC=5
PROX=dict(rhino=[('chest',(1.35,1.42,1.45),(1.0,0,.15)),('hip',(1.35,1.3,1.3),(-1.6,0,.1)),('head',(1.25,.66,.55),(1.2,0,-.05)),('neck',(.8,.95,.95),(.3,0,0))]+[(l+i,(.62,.4,.4),(.6,0,0)) for l in LEGS for i in '12']+[(l+'4',(.55,.5,.3),(0,0,.3)) for l in LEGS],
          wolf=[('chest',(1.1,.72,.9),(.8,0,0)),('hip',(1.2,.6,.65),(-1.2,0,.1))]+[(l+'4',(.4,.35,.25),(0,0,.2)) for l in LEGS])
if os.environ.get('NOFEET','1')=='1': PROX['rhino']=[q for q in PROX['rhino'] if q[0][-1]!='4' and not (q[0][-1]=='2')]
px={}
for nm in PROX:
    if W_=='B' and nm=='wolf': continue
    for i,(part,s,o) in enumerate(PROX[nm]): q=body(nm,boxv(*s,o),BF,(0,0,0),'ACTIVE','CONVEX_HULL',9000,fr=.1); q.rigid_body.kinematic=True; px[nm,i]=(q,part,part in('chest','hip','head','neck') and nm=='rhino')
for f in range(F0,F1+1):
    for nm,rob,fn in (('rhino',R,rhino),('wolf',W,wolf)):
        if (nm,0) not in px: continue
        o=rob.solve(fn(f+OFF))
        for (n2,i),(q,part,heavy) in px.items():
            if n2!=nm: continue
            l,r,_=Matrix(o[part].tolist()).decompose()
            if f>F0 and r.dot(q.rotation_quaternion)<0: r=-r
            if W_=='A' and heavy and f+OFF>CUTOFF: l=l+Vector((0,0,60.+f))
            q.location=l; q.rotation_quaternion=r; q.keyframe_insert('location',frame=f); q.keyframe_insert('rotation_quaternion',frame=f)

rg=np.random.default_rng(5); Z=np.load(f'p{W_}.npz',allow_pickle=True); P=Z['pose']; pie=Z['pie']; f0=int(Z['f0']); th=.7 if W_=='A' else .6; nP=len(P)
from mathutils import Quaternion
def M_(p): m=Quaternion(p[3:]).normalized().to_matrix().to_4x4(); m.translation=Vector(p[:3]); return m
lv=[i for i,q in enumerate(pie) if q.get('live')]; mv={i:np.linalg.norm(P[:,i,:3]-P[0,i,:3],axis=1) for i in lv}; go=[i for i in lv if mv[i][-1]>.25]
def anim(o,path,t1=None):
    q0=None
    for k in range(nP):
        fr=k+f0-OFF
        if t1 is not None and fr>t1: break
        l,r,_=path(k).decompose()
        if q0 and r.dot(q0)<0: r=-r
        q0=r; o.location=l; o.rotation_quaternion=r; o.keyframe_insert('location',frame=fr); o.keyframe_insert('rotation_quaternion',frame=fr)
for i in go:   # the big pieces move as in the first pass
    q=pie[i]; n=len(q['poly']); c=q['poly'].mean(0); xm=(q['a']+q['b'])/2; pl=c+(q['poly']-c)*.96; v=[(q['a']-xm,*(p-c)) for p in pl]+[(q['b']-xm,*(p-c)) for p in pl]; o=body('big',v,[tuple(range(n))[::-1],tuple(range(n,2*n))]+[(j,(j+1)%n,n+(j+1)%n,n+j) for j in range(n)],P[0,i,:3],mass=q['m']); o.rigid_body.kinematic=True; anim(o,lambda k:M_(P[k,i]))
CH=[]; BFc=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
cen=np.array((.1,2.55) if W_=='A' else (-.2,2.7)); wt=np.array([np.sqrt(pie[i]['m'])/(.6+np.linalg.norm(pie[i]['poly'].mean(0)-cen))**1.2 for i in go]); wt/=wt.sum(); NC=620
for i in rg.choice(go,NC,p=wt):   # chips sit on the broken edges and leave with their stone, then fly on their own
    q=pie[i]; po=q['poly']; j=rg.integers(len(po)); e=po[j]+(po[(j+1)%len(po)]-po[j])*rg.random(); xm=(q['a']+q['b'])/2; c=po.mean(0); loc=np.array([rg.uniform(q['a'],q['b'])-xm,*((e-c)*.99)]); s=float(np.clip(rg.lognormal(np.log(.045),.5),.018,.14)); v=np.array([(a*s,b*s*.8,d*s*.6) for a in(-1,1) for b in(-1,1) for d in(-1,1)])*rg.uniform(.55,1.15,(8,3)); t=int(np.argmax(mv[i]>rg.uniform(.05,.35))); rel=t+f0-OFF+1
    o=body('chip',v,BFc,(0,0,0),mass=2400*s**3*4,trig=rel+OFF,fr=.9,rest=.18,lay=(0,),ld=.12,ad=.15); L=Matrix.Translation(loc); anim(o,lambda k:M_(P[k,i])@L,rel); CH.append((o,v,rel+OFF,s))
if W_=='B':   # the bent column and the falling beam carry the walkway plates; both push the stones
    S=np.load('steel.npz'); sf=int(S['f0'])
    def fr_(nm,k,a,b):
        X=S[nm][min(max(k+f0-sf,0),len(S[nm])-1)].reshape(-1,4,3).astype(float); p=X[a:b].mean((0,1)); z=X[b-1].mean(0)-X[a].mean(0); z/=np.linalg.norm(z); x=(X[a:b,1]-X[a:b,0]).mean(0); x-=z*(x@z); x/=np.linalg.norm(x); m=np.eye(4); m[:3,0]=x; m[:3,1]=np.cross(z,x); m[:3,2]=z; m[:3,3]=p; return Matrix(m.tolist())
    for nm,n,h,ln in (('C0',46,.21,9.05),('C1',46,.21,9.05),('D',45,.25,11.)):
        st=6
        for a in range(0,n-1,st): b=min(n,a+st+1); L=ln*(b-1-a)/(n-1)/2; o=body('seg',boxv(.21 if nm!='D' else .25,h if nm!='D' else .5,L),BFc,(0,0,0),mass=600,fr=.6); o.rigid_body.kinematic=True; anim(o,lambda k:fr_(nm,k,a,b))
    PL=[]
    for sx in (-1,1):
        for j in range(7): o=body('plate',boxv(1.18,.76,.035),BFc,(COLX+.1+sx*1.22,-4.65+1.55*j,10.19),mass=210,trig=209+rg.uniform(0,2.),fr=.6,rest=.12); PL.append(o)
        for j in range(4): o=body('stringer',boxv(.07,1.3,.10),BFc,(COLX+.1+sx*2.2,-4.1+2.7*j,10.05),mass=160,trig=210+rg.uniform(0,2.),fr=.5,rest=.12); PL.append(o)
else: PL=[]
print('chips',len(CH),'big',len(go),round(time.time()-T0),flush=True); A=[c[0] for c in CH]+PL; out=np.zeros((nP,len(A),7),np.float32); T1=time.time()
for f in range(F0,F1+1):
    sc.frame_set(f); dg=bpy.context.evaluated_depsgraph_get(); k=f+OFF-f0
    if 0<=k<nP:
        for i,o in enumerate(A): l,r,_=o.evaluated_get(dg).matrix_world.decompose(); out[k,i]=(*l,*r)
print('sim',round(time.time()-T1)); np.savez(f'q{W_}.npz',f0=f0,pose=out,nchip=len(CH),v=np.array([c[1] for c in CH],np.float32),rel=np.array([c[2] for c in CH]),plate=[o.name.split('.')[0] for o in PL],allow_pickle=True)
sp=np.linalg.norm(np.diff(out[:,:len(CH),:3],axis=0),axis=2)*24; print('chip speed med/p95/max',np.percentile(sp.max(0),[50,95,100]).round(1),'end z med',np.median(out[-1,:len(CH),2]).round(2))
if PL: print('plates z',[out[k-f0,len(CH):,2].mean().round(1) for k in (208,215,222,230,239)])
