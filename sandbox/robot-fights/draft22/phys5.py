"""test B physics. Reinforced panel 6 x 3.75 m, 22 cm: cells glued by concrete that cracks at its own strength, steel bars that hold on after the crack and pull out later. Real gravity, real time, Bullet at 40 steps a frame"""
import sys,os; sys.path[:0]=[os.path.expanduser('~/f2/t3'),os.path.expanduser('~/f2/t2'),os.path.expanduser('~/f2')]
import bpy,numpy as np,time
from mathutils import Matrix,Vector
from ram import *; T0=time.time(); SUB=int(os.environ.get('SUBS','40')); G_=float(os.environ.get('GLUE','1')); STEEL=float(os.environ.get('STEEL','1')); NF=NB_
X0,X1,Z0,Z1=-3.1,2.75,.3,4.05; CEN=(CX,2.35-Z0)
bpy.ops.wm.read_factory_settings(use_empty=True); sc=bpy.context.scene; coll=sc.collection; sc.frame_start=1; sc.frame_end=NF; sc.render.fps=24
bpy.ops.rigidbody.world_add(); rw=sc.rigidbody_world; rw.substeps_per_frame=SUB; rw.solver_iterations=40; rw.use_split_impulse=True; rw.point_cache.frame_start=1; rw.point_cache.frame_end=NF; rwc=bpy.data.collections.new('rb'); rw.collection=rwc; cc=bpy.data.collections.new('rc'); rw.constraints=cc; vl=bpy.context.view_layer
BF=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
def boxv(a,b,c,o=(0,0,0)): return [(o[0]+x*a,o[1]+y*b,o[2]+z*c) for x in(-1,1) for y in(-1,1) for z in(-1,1)]
def body(name,v,f,loc,kind='ACTIVE',shape='CONVEX_HULL',mass=100,trig=None,fr=.75,rest=float(os.environ.get("REST",".02"))):
    me=bpy.data.meshes.new(name); me.from_pydata([tuple(map(float,q)) for q in v],[],f); me.update(); o=bpy.data.objects.new(name,me); coll.objects.link(o); o.location=loc; o.rotation_mode='QUATERNION'; vl.objects.active=o; rwc.objects.link(o); rb=o.rigid_body
    rb.type=kind; rb.collision_shape=shape; rb.mass=mass; rb.friction=fr; rb.restitution=rest; rb.use_margin=True; rb.collision_margin=.002; rb.use_deactivation=False; rb.linear_damping=.01; rb.angular_damping=.06
    if trig: rb.kinematic=True; rb.keyframe_insert('kinematic',frame=1); rb.keyframe_insert('kinematic',frame=trig-1); rb.kinematic=False; rb.keyframe_insert('kinematic',frame=trig)
    return o
def joint(a,b,p,thr,kind='FIXED'):
    e=bpy.data.objects.new('j',None); e.location=p; coll.objects.link(e); cc.objects.link(e); c=e.rigid_body_constraint; c.type=kind; c.object1=a; c.object2=b; c.disable_collisions=(kind=='FIXED'); c.use_breaking=True; c.breaking_threshold=thr; return e
body('floor',boxv(60,60,1),BF,(0,0,-1),'PASSIVE','BOX',fr=.9); body('kerb',boxv(18,1.35,.1),BF,(14.4,15.95,.1),'PASSIVE','BOX',fr=.9); body('sill',boxv(3.2,.2,.15),BF,(-.17,17.42,.15),'PASSIVE','BOX',fr=.9)
for x in(-3.35,3.0): body('colm',boxv(.25,.3,2.5),BF,(x,17.32,2.5),'PASSIVE','BOX')
PROX=[('head',(1.18,.50,.50),(1.2,0,-.05)),('head',(.22,.16,.5),(2.35,0,.55)),('neck',(.8,.86,.86),(.25,0,0)),('chest',(1.25,1.62,1.45),(1.0,0,.08))]+[(l+k,(.34,.36,.62),(0,0,-.35)) for l in('FL','FR') for k in('2','3')]
px=[]
for part,s,o in PROX:
    a,b,c=s; v=[(o[0]+x*a,o[1]+y*b*k,o[2]+z*c*k) for x,k in((-1,.9),(-.3,1.),(.6,.82),(1.,.5)) for y,z in((1,.45),(.45,1),(-.45,1),(-1,.45),(-1,-.45),(-.45,-1),(.45,-1),(1,-.45))]; f=[(i*8+j,i*8+(j+1)%8,i*8+8+(j+1)%8,i*8+8+j) for i in range(3) for j in range(8)]+[tuple(range(8))[::-1],tuple(range(24,32))]
    q=body('ram',v,f,(0,0,0),'ACTIVE','CONVEX_HULL',9000,fr=.06,rest=.0); q.rigid_body.kinematic=True; px.append((q,part))
for f in range(1,NF+1):
    o=R.solve(pose(f))
    for q,part in px:
        l,r,_=Matrix(o[part].tolist()).decompose()
        if f>1 and r.dot(q.rotation_quaternion)<0: r=-r
        q.location=l; q.rotation_quaternion=r; q.keyframe_insert('location',frame=f); q.keyframe_insert('rotation_quaternion',frame=f)
rg=np.random.default_rng(int(os.environ.get('SEED','5'))); PIE=[]; import frac3
HW=Z1-Z0; P=frac3.seeds(rg,X0,X1,TH,HW,CEN); C,N=frac3.cells(P,X0,X1,TH,HW); print('cut',len(C),round(time.time()-T0),flush=True)
# lumps: groups of stones that hold together four times better than the cracks between the groups
q=np.c_[rg.uniform(X0,X1,900),rg.uniform(TH*.3,TH*.7,900),rg.uniform(0,HW,900)]; r=np.hypot(q[:,0]-CEN[0],q[:,2]-CEN[1]); q=q[rg.random(900)<np.interp(r,(0,.6,1.4,3),(.8,.3,.12,.07))]; from scipy.spatial import cKDTree
O=np.array([c['o'] for c in C]); G=cKDTree(q).query(O+frac3.n3(O,.5)*.15)[1]
from scipy.spatial import ConvexHull
for i,c in enumerate(C):
    o=c['o']; v=o+(c['v']-o)*(1-min(.05,.004/c['vol']**(1/3))); h=ConvexHull(v); fix=v[:,0].min()<X0+.02 or v[:,0].max()>X1-.02 or v[:,2].max()>HW-.02; m=2400*c['vol']; loc=np.array([o[0],WY+o[1],o[2]+Z0])
    PIE.append(dict(o=body('c',v-o,[tuple(int(k) for k in t) for t in h.simplices],loc,'PASSIVE' if fix else 'ACTIVE',mass=m,trig=None if fix else int(HITF)-2,fr=.8),loc=loc,m=m,fix=fix,g=int(G[i])))
J=[]; SIG=float(os.environ.get('SIG','1500')); LK=float(os.environ.get('LUMP','6'))
for a,b,A_,c in N:
    if PIE[a]['fix'] and PIE[b]['fix']: continue
    p=(c[0],WY+c[1],c[2]+Z0); joint(PIE[a]['o'],PIE[b]['o'],p,max(3,A_*SIG*(LK if G[a]==G[b] else 1)*G_*rg.lognormal(0,.35))); J.append((a,b,0,*p))
# steel mesh: 12 mm bars every 25 cm both ways in the middle of the wall. A bar holds on after the concrete has cracked and is torn out later
T=cKDTree(P); BARS=[]
for ax,rng_,s0 in((0,np.arange(.18,HW,.25),0),(2,np.arange(X0+.15,X1,.25),1)):
    for s in rng_:
        L=np.arange(X0+.01,X1-.01,.02) if ax==0 else np.arange(.01,HW-.01,.02); d=TH*(.44 if ax==0 else .52); pt=np.c_[L,np.full(len(L),d),np.full(len(L),s)] if ax==0 else np.c_[np.full(len(L),s),np.full(len(L),d),L]; own=T.query(pt)[1]; BARS.append((pt+[0,WY,Z0],own)); k=np.flatnonzero(own[1:]!=own[:-1])
        for j in k:
            a,b=int(own[j]),int(own[j+1]); p=(pt[j]+pt[j+1])/2+[0,WY,Z0]
            if PIE[a]['fix'] and PIE[b]['fix']: continue
            e=joint(PIE[a]['o'],PIE[b]['o'],p,STEEL*38*rg.uniform(.6,1.3),'POINT'); e.rigid_body_constraint.disable_collisions=False; J.append((a,b,1,*p))
RI=[]
print('cells',len(PIE),'joints',len(J),'bars',sum(j[2] for j in J),round(time.time()-T0),flush=True); pose_=np.zeros((NF+1,len(PIE),7),np.float32); T1=time.time()
for f in range(1,NF+1):
    sc.frame_set(f); dg=bpy.context.evaluated_depsgraph_get()
    for i,p in enumerate(PIE): l,r,_=p['o'].evaluated_get(dg).matrix_world.decompose(); pose_[f,i]=(*l,*r)
    if f%20==0: print('sim',f,round(time.time()-T1),flush=True)
pose_[0]=pose_[1]; J=np.array(J); q=pose_
np.savez(os.environ.get('OUTP','/root/hd/p5.npz'),P=P,bars=np.array(BARS+[None],object),pose=q,J=J,RI=np.array(RI),pie=np.array([{k:v for k,v in p.items() if k!='o'} for p in PIE],object),allow_pickle=True)
m=np.array([p['m'] for p in PIE]); d=np.linalg.norm(q[:,:,:3]-q[0,:,:3],axis=2); sp=np.linalg.norm(np.diff(q[:,:,:3],axis=0),axis=2)*24; out=d[-1]>.3
print('out',out.sum(),'t',round(m[out].sum()/1000,2),'landed y<17',((q[-1,:,1]<17.1)&out).sum(),'in air at end',((q[-1,:,2]>.6)&out&(sp[-1]>.3)).sum())
for a,b in((0,1),(1,5),(5,20),(20,60),(60,900)): s=out&(m>=a)&(m<b); print(a,b,'n',s.sum(),'vmax med/max',np.round([np.median(sp[:,s].max(0)),sp[:,s].max()],1) if s.any() else '','throw into hall med/max',np.round([np.median(17.4-q[-1,s,1]),(17.4-q[-1,s,1]).max()],1) if s.any() else '')
vz=np.diff(q[:,:,2],axis=0)*24; az=np.diff(vz,axis=0)*24
for f in range(28,119,8):
    air=(sp[f]>.5)&(q[f,:,2]>.6); print(f,'moving',air.sum(),'free fall %',round(100*(abs(az[f][air]+9.81)<2).mean()) if air.any() else 0,end=' | ')
