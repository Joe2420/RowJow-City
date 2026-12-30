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
PROX=[('head',(1.18,.50,.50),(1.2,0,-.05)),('head',(.22,.16,.5),(2.35,0,.55)),('neck',(.8,.86,.86),(.25,0,0)),('chest',(1.3,1.35,1.35),(1.0,0,.12))]
px=[]
for part,s,o in PROX:
    a,b,c=s; v=[(o[0]+x*a,o[1]+y*b*k,o[2]+z*c*k) for x,k in((-1,.9),(-.3,1.),(.6,.82),(1.,.5)) for y,z in((1,.45),(.45,1),(-.45,1),(-1,.45),(-1,-.45),(-.45,-1),(.45,-1),(1,-.45))]; f=[(i*8+j,i*8+(j+1)%8,i*8+8+(j+1)%8,i*8+8+j) for i in range(3) for j in range(8)]+[tuple(range(8))[::-1],tuple(range(24,32))]
    q=body('ram',v,f,(0,0,0),'ACTIVE','CONVEX_HULL',9000,fr=.25,rest=.0); q.rigid_body.kinematic=True; px.append((q,part))
for f in range(1,NF+1):
    o=R.solve(pose(f))
    for q,part in px:
        l,r,_=Matrix(o[part].tolist()).decompose()
        if f>1 and r.dot(q.rotation_quaternion)<0: r=-r
        q.location=l; q.rotation_quaternion=r; q.keyframe_insert('location',frame=f); q.keyframe_insert('rotation_quaternion',frame=f)
rg=np.random.default_rng(int(os.environ.get('SEED','5'))); PIE=[]; ID={}
def field():
    """crack pattern: crushed zone where horn and brow land, then rays and rings, then big slabs"""
    c=np.array(CEN); S=[]; tip=c+[0,.35]
    for ctr,n,r0 in((tip,150,.55),(c+[0,-.35],90,.62)): a=rg.uniform(0,2*np.pi,n); r=r0*rg.uniform(0,1,n)**.75; S.append(ctr+np.c_[r*np.cos(a),r*np.sin(a)])
    for k in range(13):   # rays: pairs of points on both sides of a wandering line make a crack along it
        a=2*np.pi*(k+rg.uniform(-.3,.3))/13; p=c+np.array([np.cos(a),np.sin(a)])*.6; w=rg.uniform(.05,.09)
        for _ in range(9):
            a+=rg.normal(0,.16); st=rg.uniform(.13,.34)*(1+.5*np.linalg.norm(p-c)); p=p+np.array([np.cos(a),np.sin(a)])*st; n=np.array([-np.sin(a),np.cos(a)]); S.append(np.array([p+n*w,p-n*w*rg.uniform(.7,1.3)])); w*=1.22
    q=np.c_[rg.uniform(X0,X1,600),rg.uniform(0,Z1-Z0,600)]; keep=[]
    allp=np.concatenate(S)
    for p in q:
        d=np.linalg.norm(p-c); m=.16+.17*max(0,d-.6)*rg.uniform(.6,1.9)
        if np.linalg.norm(allp-p,axis=1).min()>m*.75 and all(np.linalg.norm(p-k)>m for k in keep): keep.append(p)
    P=np.concatenate([allp,np.array(keep)]); return P[(P[:,0]>X0+.03)&(P[:,0]<X1-.03)&(P[:,1]>.03)&(P[:,1]<Z1-Z0-.03)]
from scipy.spatial import Voronoi; from frac import clip
def vor(P):
    y0,y1,z1=X0,X1,Z1-Z0; m=np.r_[P,P*[1,-1],np.c_[P[:,0],2*z1-P[:,1]],np.c_[2*y0-P[:,0],P[:,1]],np.c_[2*y1-P[:,0],P[:,1]]]; vo=Voronoi(m); out=[]
    for i in range(len(P)): reg=vo.regions[vo.point_region[i]]; out.append(clip(vo.vertices[reg],(y0,0),(y1,z1)) if -1 not in reg and len(reg)>2 else None)
    return out,[(a,b,np.linalg.norm(np.subtract(*vo.vertices[v])),vo.vertices[v]) for (a,b),v in zip(vo.ridge_points,vo.ridge_vertices) if a<len(P) and b<len(P) and -1 not in v]
P=field(); polys,nb=vor(P); RI=[]
def add(poly,ya,yb,skin,fix):
    c=poly.mean(0); ar=.5*abs(np.dot(poly[:,0],np.roll(poly[:,1],1))-np.dot(poly[:,1],np.roll(poly[:,0],1))); h=(yb-ya)/2; o=np.array([c[0],WY+(ya+yb)/2,c[1]+Z0]); s=c+(poly-c)*(1-min(.06,.005/np.sqrt(ar))); n=len(s); k=rg.uniform(.80,1.,n)[:,None]
    v=[(p[0]-c[0],-h,p[1]-c[1]) for p in s]+[(p[0]-c[0],h,p[1]-c[1]) for p in c+(s-c)*k]; f=[tuple(range(n)),tuple(range(n,2*n))[::-1]]+[(j,n+j,n+(j+1)%n,(j+1)%n) for j in range(n)]; m=max(.15,2400*ar*2*h)
    PIE.append(dict(o=body('c',v,f,o,'PASSIVE' if fix else 'ACTIVE',mass=m,trig=None if fix else int(HITF)-2),loc=o,poly=poly,m=m,ar=ar,fix=fix,ya=ya,yb=yb,skin=skin)); return len(PIE)-1
J=[]
for i,poly in enumerate(polys):
    if poly is None: continue
    c=poly.mean(0); d=np.linalg.norm(c-np.array(CEN)); ar=.5*abs(np.dot(poly[:,0],np.roll(poly[:,1],1))-np.dot(poly[:,1],np.roll(poly[:,0],1))); fix=poly[:,0].min()<X0+.01 or poly[:,0].max()>X1-.01 or poly[:,1].max()>Z1-Z0-.01
    if not fix and d<1.9 and rg.random()<(.72 if d<1.1 else .45):   # the blow comes from outside: thin plates spall off the inner face
        t=rg.uniform(.035,.09); a=add(poly,0.,t,(True,False),False); b=add(poly,t,TH,(False,True),False); ID[i]=(b,a); p=(PIE[a]['loc']+PIE[b]['loc'])/2; p[1]=WY+t; joint(PIE[a]['o'],PIE[b]['o'],p,max(6,ar*700*G_*rg.lognormal(0,.5))); J.append((a,b,0,*p))
    else: a=add(poly,0.,TH,(True,True),fix); ID[i]=(a,a)
for i,j,L,rv in nb:
    if i not in ID or j not in ID or L<.015: continue
    for lay in(0,1):
        a,b=ID[i][lay],ID[j][lay]
        if lay==1 and (ID[i][0]==ID[i][1] and ID[j][0]==ID[j][1]): continue
        A_,B_=PIE[a],PIE[b]
        if A_['fix'] and B_['fix']: continue
        h=min(A_['yb'],B_['yb'])-max(A_['ya'],B_['ya'])
        if h<=0: continue
        p=np.array([(A_['loc'][0]+B_['loc'][0])/2,WY+(min(A_['yb'],B_['yb'])+max(A_['ya'],B_['ya']))/2,(A_['loc'][2]+B_['loc'][2])/2]); joint(A_['o'],B_['o'],p,max(5,L*h*1900*G_*rg.lognormal(0,.45))); bar=0
        if lay==0 and L>.10 and rg.random()<min(1,L/.30): bar=1; e=joint(A_['o'],B_['o'],p,62*STEEL*max(1,L/.2)*rg.uniform(.7,1.3),'POINT'); e.rigid_body_constraint.disable_collisions=False
        J.append((a,b,bar,*p)); RI.append((a,b,*rv.ravel()))
print('cells',len(PIE),'joints',len(J),'bars',sum(j[2] for j in J),round(time.time()-T0),flush=True); pose_=np.zeros((NF+1,len(PIE),7),np.float32); T1=time.time()
for f in range(1,NF+1):
    sc.frame_set(f); dg=bpy.context.evaluated_depsgraph_get()
    for i,p in enumerate(PIE): l,r,_=p['o'].evaluated_get(dg).matrix_world.decompose(); pose_[f,i]=(*l,*r)
    if f%20==0: print('sim',f,round(time.time()-T1),flush=True)
pose_[0]=pose_[1]; J=np.array(J); q=pose_
np.savez(os.environ.get('OUTP','/root/hd/pB.npz'),pose=q,J=J,RI=np.array(RI),pie=np.array([{k:v for k,v in p.items() if k!='o'} for p in PIE],object),allow_pickle=True)
m=np.array([p['m'] for p in PIE]); d=np.linalg.norm(q[:,:,:3]-q[0,:,:3],axis=2); sp=np.linalg.norm(np.diff(q[:,:,:3],axis=0),axis=2)*24; out=d[-1]>.3
print('out',out.sum(),'t',round(m[out].sum()/1000,2),'landed y<17',((q[-1,:,1]<17.1)&out).sum(),'in air at end',((q[-1,:,2]>.6)&out&(sp[-1]>.3)).sum())
for a,b in((0,1),(1,5),(5,20),(20,60),(60,900)): s=out&(m>=a)&(m<b); print(a,b,'n',s.sum(),'vmax med/max',np.round([np.median(sp[:,s].max(0)),sp[:,s].max()],1) if s.any() else '','throw into hall med/max',np.round([np.median(17.4-q[-1,s,1]),(17.4-q[-1,s,1]).max()],1) if s.any() else '')
vz=np.diff(q[:,:,2],axis=0)*24; az=np.diff(vz,axis=0)*24
for f in range(28,119,8):
    air=(sp[f]>.5)&(q[f,:,2]>.6); print(f,'moving',air.sum(),'free fall %',round(100*(abs(az[f][air]+9.81)<2).mean()) if air.any() else 0,end=' | ')
