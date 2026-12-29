"""phys3.py A|B : first pass. Slab cells are glued to their neighbours; a joint fails when the impulse on it exceeds the strength of the concrete that connects the two cells. The robots push as moving bodies. Writes pA.npz / pB.npz"""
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
CUTOFF=1e9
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
rg=np.random.default_rng(int(os.environ.get('SEED','11'))); PIE=[]; NB=[]
def wall(x,th,y0,y1,z1,cen,rad,rel,n0,n1,nf):
    P,polys,nb=cells(rg,y0,y1,z1,cen,rad,n0,n1,nf); cen=np.array(cen); H={}
    for i,poly in enumerate(polys):
        if poly is None: continue
        c=poly.mean(0); d=np.linalg.norm((c-cen)*[1,.95]); ar=.5*abs(np.dot(poly[:,0],np.roll(poly[:,1],1))-np.dot(poly[:,1],np.roll(poly[:,0],1))); an=np.arctan2(*(c-cen)); live=d<rad*(1+.12*np.sin(3*an+x)+.07*np.sin(5*an)); two=live and ar>.10 and rg.random()<.6; cut=x+th*rg.uniform(-.12,.22); L=((x-th/2,cut,(True,False)),(cut,x+th/2,(False,True))) if two else ((x-th/2,x+th/2,(True,True)),); H[i]=[]
        for a,b,sk in L:
            o=np.array([(a+b)/2,*c]); sh=c+(poly-c)*(1-min(.06,.016/np.sqrt(ar))); v=[(a-o[0],*(p-c)) for p in sh]+[(b-o[0],*(p-c)) for p in sh]; n=len(sh); f=[tuple(range(n))[::-1],tuple(range(n,2*n))]+[(j,(j+1)%n,n+(j+1)%n,n+j) for j in range(n)]
            m=2400*ar*(b-a); ob=body('c',v,f,o,'ACTIVE' if live else 'PASSIVE',mass=m,trig=rel if live else None) if live or d<rad*2.4 else None; H[i].append((ob,o,ar,live)); PIE.append(dict(o=ob,loc=o,live=live,poly=poly,a=a,b=b,sk=sk,m=m,d=d,box=(y0,y1,z1)))
        if two: joint(H[i][0][0],H[i][1][0],(cut,*c),ar*2600*G_*rg.uniform(.5,1.6))
    nj=0
    for i,j,L in nb:
        for a in H.get(i,()):
            for b in H.get(j,()):
                if not a[0] or not b[0] or not (a[3] or b[3]): continue
                p=(a[1]+b[1])/2; w=min(1.,(abs(a[1][0]-b[1][0])<th*.4)*1.); 
                if w<=0 or L<.03: continue
                NB.append((next(k for k,q in enumerate(PIE) if q['o']==a[0]),next(k for k,q in enumerate(PIE) if q['o']==b[0]))); joint(a[0],b[0],p,max(60,L*th*3000*G_*rg.lognormal(0,.55)*(1.6 if min(a[2],b[2])>.45 else 1.))); nj+=1
    print('cells',len(H),'joints',nj,flush=True)
if W_=='A':
    wall(WALL1,.7,-16,16,15,(.1,2.55),3.5,42.6,150,170,70)
    # the truck on its springs, 7.5 t; oil drums and a stack of boards near the wall
    q=Matrix.Rotation(np.radians(14),4,'Z').to_quaternion(); tb=body('truck',[v for v in boxv(3.45,1.28,.95,(0,0,.55))],BF,(-23.5,7.4,1.55),'ACTIVE',mass=7500,rot=q,fr=.6,rest=.1,ld=.0,ad=.0); an=body('anchor',boxv(.1,.1,.1),BF,(-23.5,7.4,-3),'PASSIVE',lay=(9,))
    k=lambda f,m=7500: m*(2*np.pi*f)**2; e=joint(tb,an,(-23.5,7.4,1.0),0,'GENERIC_SPRING'); e.rotation_mode='QUATERNION'; e.rotation_quaternion=q; c=e.rigid_body_constraint
    for a,fq,dm in (('x',2.6,.25),('y',2.2,.25),('z',1.7,.22)): setattr(c,f'use_spring_{a}',True); setattr(c,f'spring_stiffness_{a}',k(fq)); setattr(c,f'spring_damping_{a}',2*dm*np.sqrt(k(fq)*7500))
    for a,fq,I_,dm in (('x',1.25,6500,.2),('y',1.5,30000,.22),('z',2.6,30000,.3)): setattr(c,f'use_spring_ang_{a}',True); setattr(c,f'spring_stiffness_ang_{a}',k(fq,I_)); setattr(c,f'spring_damping_ang_{a}',2*dm*np.sqrt(k(fq,I_)*I_))
    PIE.append(dict(o=tb,tag='truck')); cyl=[(.29*np.cos(a),.29*np.sin(a),z) for z in(-.44,.44) for a in np.linspace(0,2*np.pi,14,False)]; cf=[tuple(range(14))[::-1],tuple(range(14,28))]+[(i,(i+1)%14,14+(i+1)%14,14+i) for i in range(14)]
    for x,y,z in ((-27.4,-5.1,.45),(-26.8,-5.4,.45),(-27.1,-4.5,.45),(-27.1,-5.0,1.34),(-26.2,-6.6,.45),(-25.4,5.3,.45),(-26.0,5.0,.45),(-20.6,-7.2,.45),(-20.1,-6.8,.45),(-27.9,6.2,.45)): PIE.append(dict(o=body('drum',cyl,cf,(x,y,z),mass=24 if y<0 else 60,trig=42,rest=.25,fr=.5),tag='drum'))
else: wall(WALL2,.6,-7.5,7.5,8.5,(-.2,2.7),3.9,195.4,170,170,34)
l_=body('lens',boxv(1.3,1.3,1.3),BF,camraw(72 if W_=='A' else 215)[1],'PASSIVE','BOX',fr=.0); 
D=[p for p in PIE if p['o'] is not None]; print('bodies',len(D),round(time.time()-T0),flush=True); T1=time.time(); pose=np.zeros((F1+1,len(PIE),7),np.float32); pose[:,:,3]=1
for i,p in enumerate(PIE):
    if p['o'] is None: pose[:,i,:3]=p['loc']
for f in range(F0,F1+1):
    sc.frame_set(f); dg=bpy.context.evaluated_depsgraph_get()
    for i,p in enumerate(PIE):
        if p['o'] is not None: l,r,_=p['o'].evaluated_get(dg).matrix_world.decompose(); pose[f,i]=(*l,*r)
    if f%25==0: print('sim',f+OFF,round(time.time()-T1),flush=True)
ps=pose[FA[0]-OFF:FA[1]+1-OFF]; tg=np.array([p.get('tag','c') for p in PIE])
np.savez(f'p{W_}.npz',f0=FA[0],pose=ps,tag=tg,pie=np.array([{k:v for k,v in p.items() if k!='o'} for p in PIE],object),allow_pickle=True)
lv=np.array([p.get('live',False) for p in PIE]); m=np.array([p.get('m',0) for p in PIE]); d=np.linalg.norm(ps[:,:,:3]-ps[0,:,:3],axis=2); sp=np.linalg.norm(np.diff(ps[:,:,:3],axis=0),axis=2)*24
loose=lv&(d[-1]>.4); print('live',lv.sum(),'broke out',loose.sum(),'mass t',round(m[loose].sum()/1000,1))
for a,b in ((0,60),(60,300),(300,900),(900,1e9)): s=loose&(m>=a)&(m<b); print(f'{a}-{b} kg',s.sum(),'top speed med/max',np.round([np.median(sp[:,s].max(0)),sp[:,s].max()],1) if s.any() else '','throw med/max',np.round([np.median(d[-1,s]),d[-1,s].max()],1) if s.any() else '','end speed',np.round(np.median(sp[-1,s]),2) if s.any() else '')
if W_=='A': i=int(np.argmax(tg=='truck')); print('truck z',np.ptp(ps[:,i,2]).round(3),'xy',np.ptp(ps[:,i,:2],0).round(3)); print('drums',d[-1,tg=='drum'].round(1))
nb=np.array(NB); q=np.abs(np.linalg.norm(ps[-1,nb[:,0],:3]-ps[-1,nb[:,1],:3],axis=1)-np.linalg.norm(ps[0,nb[:,0],:3]-ps[0,nb[:,1],:3],axis=1))<.03; par=list(range(len(PIE)))
def fd(i):
    while par[i]!=i: i=par[i]
    return i
for (a,b),k in zip(nb,q):
    if k and loose[a] and loose[b]: par[fd(a)]=fd(b)
g={}
for i in np.where(loose)[0]: g.setdefault(fd(i),[]).append(i)
print('sections (t)',sorted([round(m[v].sum()/1000,2) for v in g.values() if len(v)>1],reverse=True)[:14],'single',sum(len(v)==1 for v in g.values()))
# large sections: groups of cells still sitting together at the end of the break
