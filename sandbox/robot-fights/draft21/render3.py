"""render3.py OUT W SPP f.. : draft 2.1. New factory, broken walls, bent steel and robots in one lit scene; writes linear colour, depth and soft masks of both robots"""
import sys,os; A=sys.argv; sys.argv=['render.py',A[1],A[2],A[3],'1','0']
sys.path[:0]=[os.path.expanduser('~/f2/t3'),os.path.expanduser('~/f2/t2')]; T2=os.path.expanduser('~/f2/t2/'); HERE=os.getcwd(); os.chdir(T2)
PJ=open(T2+'proj.py').read(); a_=PJ.index("S=open('render.py')"); b_=PJ.index('exec(S)'); mode='x'; exec(PJ[a_:b_]); exec(S.split('# hall\n')[0]); os.chdir(HERE)
import cv2,time
from env import *
from env import T,I
from frac import *
from light3 import *
from warp import look
from mathutils import Quaternion
OUT,WD,SPP=A[1],int(A[2]),int(A[3]); FS=[f for f in map(int,A[4:]) if not os.path.exists(f'{OUT}/{f:04d}.npz')]; os.makedirs(OUT,exist_ok=True); TH=int(os.environ.get('TH','4'))
if not FS: sys.exit()
for o,nm in ((rme,'rid'),(wme,'wid')):
    t=o.materials[0].node_tree; n=t.nodes.new('ShaderNodeOutputAOV'); n.aov_name=nm; n.inputs['Value'].default_value=1.; v=bpy.context.view_layer.aovs.add(); v.name=nm; v.type='VALUE'
    a=t.nodes.new('ShaderNodeAttribute'); a.attribute_name='dv'; n=t.nodes.new('ShaderNodeOutputAOV'); n.aov_name='dv'; t.links.new(a.outputs['Color'],n.inputs['Color']); o.attributes.new('dv','FLOAT_VECTOR','POINT')
v=bpy.context.view_layer.aovs.add(); v.name='dv'; v.type='COLOR'; bpy.context.view_layer.use_pass_object_index=True
D3=build(coll); PM=[D3['panel'],panel_r:=panel('panel_r','rest'),pbr('broken_r','gravel_concrete',1.1,attr='rest',second='granular_concrete',s2=.9,cov=(.42,.6),nz=1.6,gain=.72,sat=.5,stain=.5,dust=.45,grime=.0,bump=1.6,extra=aggr('rest'))]
def me_(n,v,f,m=None,mats=(),rest=None):
    me=bpy.data.meshes.new(n); me.from_pydata(np.asarray(v,float).tolist(),[],[tuple(map(int,q)) for q in f])
    for q in mats: me.materials.append(q)
    if m is not None: me.polygons.foreach_set('material_index',np.asarray(m,np.int32))
    if rest is not None: me.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',np.asarray(rest,np.float32).ravel())
    me.update(); return me
def ob_(n,me): o=bpy.data.objects.new(n,me); coll.objects.link(o); o.rotation_mode='QUATERNION'; return o
from scipy.spatial import ConvexHull
def shard(h,n=22):   # an uneven splinter: hull of random points with bitten corners
    p=rr.normal(0,1,(n,3)); p=p/np.abs(p).max(1,keepdims=True)*rr.uniform(.62,1.12,(n,1))*h; C=ConvexHull(p); c=p.mean(0); F=[]
    for a,b in zip(C.simplices,C.equations): u=p[a]; F.append(tuple(a) if np.cross(u[1]-u[0],u[2]-u[0])@b[:3]>0 else tuple(a[::-1]))
    return p,F
rr=np.random.default_rng(3); MOV=[]; BARS=[]; HB=[]
def wall(W_,x,th):
    Z=np.load(f'{HERE}/p{W_}.npz',allow_pickle=True); P=Z['pose']; pie=Z['pie']; f0=int(Z['f0']); SV,SF,SM=[],[],[]; k=0; hole=[]
    for i,q in enumerate(pie):
        if 'poly' not in q: MOV.append((q['tag'],P[:,i],f0,None)); continue
        v,f,m=solid(q['poly'],q['a'],q['b'],*q['box'],skin=q['sk'],step=.075 if q['live'] else .16)
        if not q['live']: SV.append(v); SF+=[tuple(np.array(g)+k) for g in f]; SM+=m; k+=len(v); continue
        c=np.array(P[0,i,:3]); o=ob_('c',me_('c',v-c,f,m,PM[1:],v)); MOV.append(('c',P[:,i],f0,o)); mv=np.linalg.norm(P[:,i,:3]-P[0,i,:3],axis=1); t=f0+int(np.argmax(mv>.25)) if mv.max()>.25 else 999; hole.append((q['poly'],t))
        if q['m']>70 and t<900:   # torn reinforcement sticks out of the bigger pieces
            b=B3(); ce=q['poly'].mean(0); R_=np.sqrt(q['m']/2400/th/3.1)
            for _ in range(rr.integers(1,4)): a=rr.choice([0,np.pi/2,np.pi,-np.pi/2]); d=np.array([rr.uniform(-.25,.25),np.cos(a),np.sin(a)]); p0=np.array([rr.uniform(q['a'],q['b'])-c[0],*(rr.normal(0,R_*.3,2))]); L=R_+rr.uniform(.05,.32); p1=p0+d*L*.75; p2=p1+(d+[rr.uniform(-.5,.5)]*3)*L*.3; b.bar(p0,p1,.011,0); b.bar(p1,p2,.011,0)
            r=b.obj('rb',[D3['rust']],coll); r.rotation_mode='QUATERNION'; HB.append((t,r)); MOV.append(('c',P[:,i],f0,r))
    ob_('stay',me_('stay',np.concatenate(SV),SF,SM,[PM[0],D3['broken']]))
    from matplotlib.path import Path
    G=[]   # bars of the wall mesh that still hang on the edge of the hole
    ps=[(Path(p),t) for p,t in hole if t<900]
    def inh(y,z):
        for p,t in ps:
            if p.contains_point((y,z)): return t
    for ax in (0,1):
        for u in np.arange(-6,7,.42) if ax==0 else np.arange(.2,8,.42):
            prev=None
            for w in np.arange(-6.5,7,.08) if ax==1 else np.arange(0,8.5,.08):
                y,z=(u,w) if ax==0 else (w,u); t=inh(y,z)
                if (t is None)!=(prev is None) and w>.1: G.append((y,z,ax,1 if t else -1,t or prev)); 
                prev=t
    for y,z,ax,s,t in G:
        if rr.random()<.25: continue
        b=B3(); L=rr.uniform(.25,1.0); p=np.array([x+rr.choice([-.2,.2])*th/.7,y,z]); d=np.array([0,s*(ax==1),s*(ax==0)],float); p-=d*.25
        for k in range(5): e=p+d*(.25 if k==0 else L/4); b.bar(p,e,.012,0); p=e; d=d+np.array([rr.uniform(.12,.6),*rr.normal(0,.12,2)]); d/=np.linalg.norm(d)
        HB.append((t+1,b.obj('stub',[D3['rust']],coll)))
    Q=np.load(f'{HERE}/q{W_}.npz',allow_pickle=True)
    for i in range(int(Q['nchip'])): v,f=shard(np.abs(Q['v'][i]).mean(0)); o=ob_('chip',me_('chip',v,f,None,[PM[2]],v+rr.uniform(0,9,3))); HB.append((float(Q['rel'][i])-1,o)); MOV.append(('c',Q['pose'][:,i],f0,o))
    for i,k in enumerate(Q['plate']):
        b=B3(); (b.bx(1.18,.76,.035,0,None,.008) if k=='plate' else b.ibeam(2.6,.2,.14,1,Rz(90),t=.012)); o=b.obj(k,[D3['grate'],D3['steel']],coll); o.rotation_mode='QUATERNION'; MOV.append(('c',Q['pose'][:,int(Q['nchip'])+i],f0,o))
wall('A',WALL1,.7); wall('B',WALL2,.6)
# the truck of the opening shot: red cab-over with a steel box; the body moves on its springs, the wheels stay
def scr(g,P,c,r):   # paint scraped off at the hits
    a=g.n('Attribute'); a.attribute_name='hit'; p=g.coord('rest'); k=g.m('MULTIPLY',g.ramp(a.outputs['Fac'],.25,.7),g.ramp(g.noise(g.scl(p,(3.,3.,26.)),1.,7,.7),.47,.55)); return g.mix(k,c,(.40,.39,.37)),g.mix(k,r,(.38,)*3)
RED=pbr('truckbox','rusty_painted_metal',1.7,attr='rest',second='rust_coarse_01',s2=1.3,cov=(.46,.58),nz=.9,gain=.95,sat=0,tint=(.40,.105,.075),metal=.1,dust=.8,grime=.5,bump=.6,stain=.6,extra=scr)
parts,_=prop(coll,'e86a62f4',7.08,np.eye(4),axis=Rz(90)); TRK=[]
for o in parts:
    m=o.data.materials[0]; n=m.name
    if 'Bed_Top' in n: bpy.data.objects.remove(o); continue
    t=m.node_tree; b=t.nodes['Principled BSDF']; b.inputs['Roughness'].default_value=.6
    if 'Glass' not in n and 'Wheel' not in n:
        l=b.inputs['Base Color'].links[0]; src=l.from_socket; bw=t.nodes.new('ShaderNodeRGBToBW'); t.links.new(src,bw.inputs[0]); no=t.nodes.new('ShaderNodeTexNoise'); no.inputs['Scale'].default_value=2.2; no.inputs['Detail'].default_value=8; tc=t.nodes.new('ShaderNodeTexCoord'); t.links.new(tc.outputs['Object'],no.inputs['Vector']); rp=t.nodes.new('ShaderNodeValToRGB'); rp.color_ramp.elements[0].position=.52; rp.color_ramp.elements[0].color=(1.15,.30,.22,1); rp.color_ramp.elements[1].position=.60; rp.color_ramp.elements[1].color=(.46,.32,.24,1); t.links.new(no.outputs[0],rp.inputs[0]); mx=t.nodes.new('ShaderNodeVectorMath'); mx.operation='SCALE'; t.links.new(rp.outputs[0],mx.inputs[0]); t.links.new(bw.outputs[0],mx.inputs['Scale']); t.links.new(mx.outputs[0],b.inputs['Base Color'])
    TRK.append((o,Matrix(o.matrix_world),'Wheel' in n))
b=B3()
def ribbed(L,H,M,n=60,k=26):
    u=np.linspace(-L,L,n*2); w=np.linspace(-H,H,k); v=[(x,0,z) for z in w for x in u]; rib=.010*np.sign(np.sin(u*2*np.pi/1.21-.6))+.004*np.sin(u*7.); v=np.array(v); v[:,1]=np.tile(rib,k); m=n*2; b.add(v,[(j*m+i,j*m+i+1,j*m+m+i+1,j*m+m+i) for j in range(k-1) for i in range(m-1)],0,M)
ribbed(2.42,.86,T(-1.05,-1.34,2.19)); ribbed(2.42,.86,T(-1.05,1.34,2.19)@Rz(180)); ribbed(1.34,.86,T(1.37,0,2.19)@Rz(90),34); ribbed(1.34,.86,T(-3.47,0,2.19)@Rz(-90),34); ribbed(2.42,1.34,T(-1.05,0,3.40)@Matrix.Rotation(np.radians(-90),4,'X') if 0 else T(-1.05,0,3.05)@np.array(Matrix.Rotation(np.radians(-90),4,'X')))
for z in (1.35,3.04): b.bx(2.45,1.375,.05,0,T(-1.05,0,z),.01)
bx=b.obj('box',[RED],coll); bx.data.attributes.new('rest','FLOAT_VECTOR','POINT').data.foreach_set('vector',np.array(b.v,np.float32).ravel()); TRK.append((bx,Matrix.Identity(4),False)); 
def hits():   # where and when stones touch the truck, from the simulation
    Z=np.load(f'{HERE}/pA.npz',allow_pickle=True); Q=np.load(f'{HERE}/qA.npz',allow_pickle=True); it=int(np.argmax([q.get('tag')=='truck' for q in Z['pie']])); P=Z['pose']; H=[]; c0=np.array([0,0,2.1]); h=np.array([3.5,1.36,1.3]); mv=0
    from mathutils import Euler
    L=[(P[:,i],np.sqrt(q['m']/2400/.7/3.14)*.9,q['m']) for i,q in enumerate(Z['pie']) if q.get('live')]+[(Q['pose'][:,i],float(np.abs(Q['v'][i]).max()),2400*8*float(np.prod(np.abs(Q['v'][i]).mean(0)))) for i in range(int(Q['nchip']))]
    ca,sa=np.cos(np.radians(14)),np.sin(np.radians(14)); T_=P[:,it,:2]
    for p,r,m in L:
        d=p[:,:2]-(T_-T_[8]+np.array([-23.5,7.4])); q=np.c_[d[:,0]*ca+d[:,1]*sa,-d[:,0]*sa+d[:,1]*ca,p[:,2]]-c0; e=np.linalg.norm(np.maximum(np.abs(q)-h,0),axis=1); v=np.linalg.norm(np.diff(p[:,:3],axis=0),axis=1)*24; dv=np.r_[0,np.abs(np.diff(v)),0]
        for k in np.where((e[:-1]<r+.05)&(dv[:len(e)-1]>2.2))[0][:3]: H.append((int(Z['f0'])+k,np.clip(q[k],-h,h)+c0,min(.20,.012*(m*dv[k])**.42),np.clip(r*.8,.07,.55)))
    return H
HIT=hits(); print('truck hits',len(HIT),sorted(HIT,key=lambda q:-q[2])[:6]); DENT=[]
def dents(o,m):   # inward push of the skin at every hit, kept from that moment on
    v=np.array([q.co for q in o.data.vertices]); M=np.array(m); w=v@M[:3,:3].T+M[:3,3]; iM=np.linalg.inv(M[:3,:3]); D=[]
    for t,p,dp,r in HIT:
        p=np.minimum(p,[9,9,2.86])
        d=np.linalg.norm(w-p,axis=1); i=np.where(d<r*2.6)[0]
        if len(i): n=np.array([0,0,2.1])-p; n[2]*=.4; n/=np.linalg.norm(n); k=np.exp(-(d[i]/r)**2); D.append((t,i,(k[:,None]*dp*n)@iM.T,k))
    if 'hit' not in o.data.attributes: o.data.attributes.new('hit','FLOAT','POINT')
    DENT.append((o,v,D))
TR0=Matrix.Translation((-23.5,7.4,0))@Matrix.Rotation(np.radians(14),4,'Z')
[dents(o,m) for o,m,wh in TRK if not wh]
b=B3(); [b.cyl(.29+(.012 if abs(z)>.4 or abs(abs(z)-.15)<.02 else 0),.03 if abs(z)>.4 or abs(abs(z)-.15)<.02 else .12,0,T(0,0,z)@ZR,n=24) for z in np.linspace(-.44,.44,13)]; b.cyl(.285,.86,0,ZR,n=24); DR=[b.obj('drum',[D3[k]],coll) for k in ('rust','green','rust','yellow','rust','green','rust','rust','green','rust')]
DR=[(DR[i] if 1 else 0) for i in range(10)]
k=0
for i,(tg,P,f0,o) in enumerate(MOV):
    if tg=='drum': DR[k].rotation_mode='QUATERNION'; MOV[i]=('c',P,f0,DR[k]); k+=1
TP=[(P,f0) for tg,P,f0,o in MOV if tg=='truck'][0]; MOV=[m for m in MOV if m[0]=='c']
for i_,o in enumerate(DR):
    if i_ not in (7,8): MOV=[m for m in MOV if m[3] is not o]; bpy.data.objects.remove(o)   # these would stand in the opening shot, where there are none
# steel that bends: skins on the lattices of lat.py
SL=np.load(f'{HERE}/steel.npz'); SKIN=[]
for nm,n in (('C0',46),('C1',46),('D',45)):
    a,h=(1.,1.) if nm!='D' else (1.,1.); t=.10 if nm!='D' else .07; pr=[(-1,-1),(1,-1),(1,-1+t),(t*.5,-1+t),(t*.5,1-t),(1,1-t),(1,1),(-1,1),(-1,1-t),(-t*.5,1-t),(-t*.5,-1+t),(-1,-1+t)]; q=len(pr); f=[(i*q+j,i*q+(j+1)%q,i*q+q+(j+1)%q,i*q+q+j) for i in range(n-1) for j in range(q)]+[tuple(range(q))[::-1],tuple((n-1)*q+j for j in range(q))]
    X=SL[nm][0].reshape(n,4,3).astype(float); PR_=np.array(pr); w=np.stack([(1-PR_[:,0])*(1-PR_[:,1]),(1+PR_[:,0])*(1-PR_[:,1]),(1+PR_[:,0])*(1+PR_[:,1]),(1-PR_[:,0])*(1+PR_[:,1])],1)/4; v=np.einsum('jk,nkd->njd',w,X).reshape(-1,3); o=ob_('steel',me_('steel',v,f,None,[pbr('st_'+nm,'rusty_painted_metal',1.6,attr='rest',second='rusty_metal_05',s2=1.3,cov=(.46,.56),nz=.9,gain=.40,sat=.5,tint=(.9,.95,1.) if nm!='D' else (1.,.62,.2),metal=.25,dust=.3,grime=0,bump=.5)],v)); SKIN.append((nm,w,o))
# floor broken by heavy steps, chips thrown up by them and by the claws (same moments as before)
crm=mat('crack',(.010,.010,.010),1.); CR=[]
for i,(t,l,p,v) in enumerate(STEPS):
    if v<4.2 or p[0]<WALL1: continue
    r=np.random.default_rng(900+i); b=B3(); s_=.55+.055*v
    for k in range(11):
        an=2*pi*k/11+r.normal(0,.2); q=V(cos(an),sin(an))*.22*s_; w_=.022*s_
        for _ in range(6): an+=r.normal(0,.5); e=q+V(cos(an),sin(an))*r.uniform(.12,.38)*s_; o_=V(-sin(an),cos(an)); w2=w_*.68; b.add([(*(q+o_*w_),0),(*(q-o_*w_),0),(*(e-o_*w2),0),(*(e+o_*w2),0)],[(0,1,2,3)],0); q=e; w_=w2
    for k in range(13): an=2*pi*k/13+r.normal(0,.2); q=r.uniform(.45,.95)*s_; a=r.uniform(.07,.22)*s_; c_=r.uniform(.6,1.2); v3=np.array([(x*a*r.uniform(.6,1.2),y*a*c_*r.uniform(.6,1.2),z*.03) for x in(-1,1) for y in(-1,1) for z in(-1,1)]); b.add(v3,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],1,T(q*cos(an),q*sin(an),.02)@Rz(np.degrees(an))@Ry(-r.uniform(5,20)))
    o=b.obj('crack',[crm,D3['floor']],coll); o.location=(p[0],p[1],.006); CR.append((t,o))
chm=[me_('ch',*shard(np.array([.55,.42,.3])),None,[D3['broken']]) for _ in range(9)]; CH=[]; r9=np.random.default_rng(9)
def burst(t,p,n,sp,up,size,dr=(0,0,0)):
    for _ in range(n): an=r9.uniform(0,2*pi); v=np.array([cos(an)*sp*r9.uniform(.2,1),sin(an)*sp*r9.uniform(.2,1),up*r9.uniform(.3,1)])+np.array(dr)*r9.uniform(.4,1.2); o=bpy.data.objects.new('ch',chm[r9.integers(9)]); coll.objects.link(o); CH.append((t,np.array(p,float)+r9.normal(0,.15,3)*[1,1,.3],v,size*r9.uniform(.3,1.3),r9.uniform(-12,12,3),o))
for t,l,p,v in STEPS:
    if v>4.2 and p[0]>WALL1: burst(t+.3,p,10,1.2+.2*v,1.2+.28*v,.045+.003*v,(.12*v,0,0))
for k in range(0,12,2): burst(LAND+k,(wx(LAND+k)-1.0,-wy(LAND+k)-.9,.05),6,1.6,2.2,.05,(0,-3.5,0))
light(sc,coll,LAMPS)
hooks=[o for o in coll.objects if o.name.startswith('43c6b3bc')]; HK=[(o,Matrix(o.matrix_world)) for o in hooks]
SH=[(s[0],.10*s[3],s[2][0]) for s in STEPS]+[(44,2.2,WALL1),(198,4,WALL2),(208,3,COLX)]
def osc(f,x,fr,ze,g):   # damped swing of hanging and sprung things after every ground shock, weaker with distance
    y=0
    for t,a,x0 in SH:
        dt=(f-t)/24
        if dt>0: y+=g*a*np.exp(-ze*2*np.pi*fr*dt)*np.sin(2*np.pi*fr*dt)*min(1,(9/max(4,abs(x-x0)))**1.3)
    return y
cd=bpy.data.cameras.new('c'); cd.sensor_width=36; cd.clip_start=.03; cd.clip_end=400; co=bpy.data.objects.new('c',cd); coll.objects.link(co); sc.camera=co
sc.render.engine='CYCLES'; cy=sc.cycles; cy.samples=SPP; cy.use_denoising=True; cy.max_bounces=4; cy.diffuse_bounces=2; cy.glossy_bounces=2; cy.use_adaptive_sampling=False; cy.device='CPU'; cy.sample_clamp_indirect=4; cy.use_light_tree=True; sc.render.threads_mode='FIXED'; sc.render.threads=TH; sc.render.use_persistent_data=True
if os.environ.get('GPU'):
    pf=bpy.context.preferences.addons['cycles'].preferences; pf.compute_device_type='OPTIX'; pf.get_devices(); [setattr(d,'use',d.type=='OPTIX') for d in pf.devices]; cy.device='GPU'; cy.denoiser='OPENIMAGEDENOISE'; cy.denoising_use_gpu=True
sc.render.resolution_x=WD; sc.render.resolution_y=WD*9//16; sc.render.image_settings.media_type='MULTI_LAYER_IMAGE'; sc.render.image_settings.file_format='OPEN_EXR_MULTILAYER'; bpy.context.view_layer.use_pass_z=True
def setmesh(me,v): me.vertices.foreach_set('co',v.astype(np.float32).ravel()); me.update()
def put(f):
    setmesh(rme,RB.at(f)); setmesh(wme,WB.at(f)); c=cam(f); cd.lens=c['lens']; co.matrix_world=Matrix(look(c).tolist())
    for _,P,f0,o in MOV: p=P[min(max(f-f0,0),len(P)-1)]; o.location=p[:3]; o.rotation_quaternion=p[3:]; 
    for t,o in HB: o.hide_render=bool(f<t)
    for _,P,f0,o in MOV:
        if np.linalg.norm(np.array(o.location)-c['pos'])<1.1: o.hide_render=True
        elif o.name.startswith('c.') or o.name=='c': o.hide_render=False
    P,f0=TP; j=min(max(f-f0,0),len(P)-1); p=P[j]; M=Matrix.Translation(p[:3])@Quaternion(p[3:]).to_matrix().to_4x4(); r=P[8]; M0=Matrix.Translation(r[:3])@Quaternion(r[3:]).to_matrix().to_4x4(); dM=(M@M0.inverted()) if f>=f0+8 else Matrix.Identity(4); dM=Matrix.Translation((0,0,osc(f,-23.5,1.7,.16,.012)))@dM
    for o,m,wh in TRK: o.matrix_world=(TR0 if wh else dM@TR0)@m
    for o,v,D in DENT:
        x=v.copy(); hh=np.zeros(len(v),np.float32)
        for t,i,d,k_ in D:
            if f>=t: x[i]+=d; hh[i]=np.maximum(hh[i],k_)
        setmesh(o.data,x); o.data.attributes['hit'].data.foreach_set('value',hh)
    for nm,w,o in SKIN: X=SL[nm][min(max(f-int(SL['f0']),0),len(SL[nm])-1)].reshape(-1,4,3).astype(float); setmesh(o.data,np.einsum('jk,nkd->njd',w,X).reshape(-1,3))
    for t,o in CR: o.hide_render=bool(f<t); o.scale=(min(1,.5+(f-t)*.25),)*2+(1,)
    for t,p,v,s,wv,o in CH:
        dt=(f-t)/24; o.hide_render=bool(dt<0)
        if dt<0: continue
        T1=(v[2]+np.sqrt(max(0,v[2]**2+2*9.8*max(0,p[2]))))/9.8; d2=min(dt,T1); x=p+v*d2+np.array([0,0,-4.9*d2*d2])
        if dt>T1: x[:2]+=v[:2]*.25*(1-np.exp(-(dt-T1)*3))
        x[2]=max(x[2],s*.25); o.location=x; o.rotation_euler=wv*min(dt,T1*1.3); o.scale=(s,)*3
    for o,m in HK: o.matrix_world=Matrix.Translation((0,0,14.3))@Matrix.Rotation(np.radians(.9*osc(f,m.translation.x,.21,.03,1.)),4,'Y')@Matrix.Rotation(np.radians(.6*osc(f+9,m.translation.x,.21,.03,1.)),4,'X')@Matrix.Translation((0,0,-14.3))@m
MO=[o for _,_,_,o in MOV]+[c[-1] for c in CH]+[o for o,_,wh in TRK if not wh]+[o for o,_ in HK]; MO=list(dict.fromkeys(MO))
for i,o in enumerate(MO): o.pass_index=i+1
CUTS=(50,94,113,154,190,240)
def cammat(c): M=np.array(look(c).tolist()) if not isinstance(look(c),np.ndarray) else look(c); return M
def motion(f,g,z,ix,dv):   # exact screen motion of every pixel from frame f to its neighbour g
    h,w=z.shape; c,c2=cam(f),cam(g); M,M2=cammat(c),np.linalg.inv(cammat(c2)); F,F2=c['lens']/36*w,c2['lens']/36*w; X,Y=np.meshgrid(np.arange(w)+.5-w/2,h/2-np.arange(h)-.5); P=np.stack([X/F*z,Y/F*z,-z,np.ones_like(z)],-1)@M.T; P[...,:3]+=dv
    T=np.concatenate([np.eye(4)[None],DM]); P=np.einsum('hwij,hwj->hwi',T[ix],P); q=P@M2.T; d=np.maximum(-q[...,2],.05); s=np.stack([q[...,0]/d*F2-X,-(q[...,1]/d*F2-Y)],-1); return (s if g>f else -s)
print('scene',sum(len(o.data.polygons) for o in coll.objects if o.type=='MESH'),flush=True)
if __name__=='__main__' and not os.environ.get('NORENDER'):
    for f in FS:
        t0=time.time(); g=f+1 if f+1 not in CUTS else f-1; put(g); M2=np.array([np.array(o.matrix_basis) for o in MO]); a2,b2=RB.at(g),WB.at(g); put(f); M1=np.array([np.array(o.matrix_basis) for o in MO]); DM=M2@np.linalg.inv(M1); rme.attributes['dv'].data.foreach_set('vector',(a2-RB.at(f)).astype(np.float32).ravel()); wme.attributes['dv'].data.foreach_set('vector',(b2-WB.at(f)).astype(np.float32).ravel()); p=f'/tmp/r3_{os.getpid()}.exr'; sc.render.filepath=p; bpy.ops.render.render(write_still=True); E={k:q for l in OpenEXR.File(p,separate_channels=True).parts for k,q in l.channels.items()}; G_=lambda q:[E[k].pixels for k in E if q in k][0]; rob=np.clip(G_('rid')+G_('wid'),0,1); dv=np.stack([G_('dv.'+q) for q in ('RGB' if any('dv.R' in k for k in E) else 'XYZ')],-1)*(rob[...,None]>.5); z=np.minimum(G_('Depth.Z'),500).astype(np.float64); ix=np.rint([E[k].pixels for k in E if 'ndex' in k][0]).astype(int); fl=motion(f,g,z,ix,dv)
        np.savez(f'{OUT}/{f:04d}.npz',c=np.stack([G_('Combined.'+q) for q in 'RGB'],-1).astype(np.float16),z=np.minimum(G_('Depth.Z'),500).astype(np.float32),r=(G_('rid')*255).clip(0,255).astype(np.uint8),w=(G_('wid')*255).clip(0,255).astype(np.uint8),i=ix.astype(np.uint16),fl=np.clip(fl,-400,400).astype(np.float16)); print('F',f,round(time.time()-t0,1),flush=True)
