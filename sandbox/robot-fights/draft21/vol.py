"""vol.py A|B f0 f1 : real smoke. Air and dust are simulated on a 25 cm grid (incompressible flow, vorticity, settling), pushed by the robots and the falling stones; dust starts where concrete really breaks, lands or is ground to powder. Every frame is lit by the lamps of the hall and stored as layers of depth"""
import torch,numpy as np,sys,json,os,time
import torch.nn.functional as Fn
torch.set_num_threads(int(os.environ.get('TT','2'))); torch.set_grad_enabled(False); W_=sys.argv[1]; HERE='/root/f2/t3/'; OUT='/root/env/V'; os.makedirs(OUT,exist_ok=True); PV=os.environ.get('SHOW'); SHOW=set(map(int,PV.split(','))) if PV else None
S=dict(np.load(HERE+'scene.npz')); [S[k].__setitem__((slice(None),1),S[k][:,0]-.7*(S[k][:,2]-S[k][:,0])) for k in 'rw']; L=json.load(open(HERE+'lights.json')); h=.25; DT=1/48
if W_=='A': O=np.array([-42.,-15.,0.]); N=(272,120,56); F=(43,190); xw,th=-30.,.7
else: O=np.array([14.,-15.,0.]); N=(176,120,56); F=(192,240); xw,th=28.9,.6
F=(F[0],int(sys.argv[2]) if len(sys.argv)>2 else F[1])
Z=np.load(HERE+f'p{W_}.npz',allow_pickle=True); P=Z['pose'].astype(np.float64); pie=Z['pie']; f0=int(Z['f0']); live=[i for i,q in enumerate(pie) if q.get('live')]; m=np.array([pie[i]['m'] for i in live]); P=P[:,live]; V=np.zeros_like(P[...,:3]); V[1:]=np.diff(P[...,:3],axis=0)*24; mv=np.linalg.norm(P[...,:3]-P[0,:,:3],axis=2); size=np.sqrt(m/2400/th/3.14)
Q=np.load(HERE+f'q{W_}.npz',allow_pickle=True); q=Q['pose'][:,:int(Q['nchip']),:3].astype(np.float64); VQ=np.zeros_like(q); VQ[1:]=np.diff(q,axis=0)*24
tb=[f0+int(np.argmax(mv[:,k]>.06)) if mv[-1,k]>.25 else 999 for k in range(len(live))]
T_=lambda a:torch.tensor(np.asarray(a),dtype=torch.float32); nx,ny,nz=N; org=T_(O)
gx=[torch.arange(n,dtype=torch.float32) for n in N]; I=torch.stack(torch.meshgrid(*gx,indexing='ij'),0); Pw=(I+.5)*h+org[:,None,None,None]   # centre of every air cell
def samp(q,idx):   # q (c,nx,ny,nz) at cell index positions idx (3,...)
    g=torch.stack([idx[2]*2/(nz-1)-1,idx[1]*2/(ny-1)-1,idx[0]*2/(nx-1)-1],-1); s=g.shape[:-1]; return Fn.grid_sample(q[None],g.reshape(1,-1,1,1,3),align_corners=True,padding_mode='border')[0].reshape(q.shape[0],*s)
u=torch.zeros(3,*N); u[0]=.10; u[1]=.05; d=torch.zeros(1,*N); rng=np.random.default_rng(4)
uv=[Pw.clone(),Pw.clone()]; age=[0.,.75]   # two sets of drifting coordinates carry the fine detail along with the air
# wall: closed except where cells have left
from matplotlib.path import Path
kx=int((xw+th*.0-O[0])/h); yz=np.stack(np.meshgrid((np.arange(ny)+.5)*h+O[1],(np.arange(nz)+.5)*h,indexing='ij'),-1).reshape(-1,2); hole=np.full(ny*nz,999)
for i,t in zip(live,tb):
    if t<999: hole=np.where(Path(pie[i]['poly']).contains_points(yz,radius=.1),np.minimum(hole,t),hole)
hole=torch.tensor(hole.reshape(ny,nz))
kxs=[torch.fft.rfftfreq(nz*2)*2*np.pi]; ky=torch.fft.fftfreq(ny)*2*np.pi; kq=torch.fft.fftfreq(nx)*2*np.pi; lam=(2*torch.cos(kq)-2)[:,None,None]+(2*torch.cos(ky)-2)[None,:,None]+(2*torch.cos(kxs[0])-2)[None,None,:]; lam[0,0,0]=1
def project(u):   # keeps the air incompressible, closed floor
    d_=(torch.roll(u[0],-1,0)-torch.roll(u[0],1,0)+torch.roll(u[1],-1,1)-torch.roll(u[1],1,1))/2; w=u[2]; dz=torch.zeros_like(w); dz[...,1:-1]=(w[...,2:]-w[...,:-2])/2; dz[...,0]=(w[...,1]+w[...,0])/2; dz[...,-1]=-(w[...,-1]+w[...,-2])/2; d_=d_+dz
    e=torch.cat([d_,d_.flip(2)],2); p=torch.fft.irfftn(torch.fft.rfftn(e)/lam,s=e.shape)[...,:nz]
    gz=torch.zeros_like(p); gz[...,1:-1]=(p[...,2:]-p[...,:-2])/2; gz[...,0]=(p[...,1]-p[...,0])/2; gz[...,-1]=(p[...,-1]-p[...,-2])/2
    return u-torch.stack([(torch.roll(p,-1,0)-torch.roll(p,1,0))/2,(torch.roll(p,-1,1)-torch.roll(p,1,1))/2,gz])
def splat(p,r,dens=0.,vel=None,k=1.):   # dust and push inside a soft ball
    r=max(r,.30); a=np.maximum(np.floor((p-r*1.6-O)/h).astype(int),0); b=np.minimum(np.ceil((p+r*1.6-O)/h).astype(int),N)
    if (b<=a).any(): return
    s=(slice(None),)+tuple(slice(i,j) for i,j in zip(a,b)); w=torch.exp(-((Pw[s]-T_(p)[:,None,None,None])**2).sum(0)/(r*r*.6))
    if dens: d[s]+=dens*w
    if vel is not None: w=(w*k).clamp(0,1); u[s]=u[s]*(1-w)+T_(vel)[:,None,None,None]*w
ev=[]   # dust events (frame, place, radius, density, velocity)
for k,t in enumerate(tb):
    if t<999: ev.append((t,P[t-f0,k,:3],size[k]*.8,1.6*min(1,size[k]*1.5),V[min(t-f0+3,len(V)-1),k]*.45))
for k in range(len(live)):   # landing: sudden loss of falling speed near the floor
    for j in range(2,len(P)):
        dv=V[j,k,2]-V[j-1,k,2]
        if dv>1.5 and P[j,k,2]<size[k]*1.3+.3 and mv[j,k]>.3: ev.append((f0+j-1,np.array([*P[j,k,:2],.2]),size[k]*1.1,min(1.5,.05*dv*np.sqrt(m[k]/60)),None,dv))
for t,x,y,z,v in S['steps']:
    if x>-30: ev.append((t,np.array([x,y,.15]),.55,.05*v,None,.25*v))
for f,x,y,z in S['skid']: ev.append((f,np.array([x,y,.15]),.4,.45,np.array([rng.normal(0,.8),-3.2,1.2])))
if W_=='B':
    for t,p,r,a in ((207.5,(33.1,-.7,1.),.8,.9),(208.3,(33.1,.85,1.2),.7,.6),(209.5,(33.1,0,9.6),.9,1.0),(210.5,(33.1,-3.5,9.8),.8,.7),(211,(33.1,3.5,9.8),.8,.7),(235,(32.4,0,4.6),1.1,1.5),(216,(33.1,.85,8.9),.7,.8)): ev.append((t,np.array(p,float),r,a,np.array([1.,0,0.])))
print(W_,'events',len(ev),flush=True)
# ---- light and layers
c2=lambda c:T_(c); LT=[]
for l in L:
    p=np.array(l['p']); t=np.array(l['t']); 
    if l['k']=='SUN': continue
    dr=(t-p)/np.linalg.norm(t-p); co=np.cos(l['s']/2) if l['k']=='SPOT' else .0; LT.append((p,dr,co,l['e']/(4*np.pi**2)*(1. if l['k']=='SPOT' else 1.6),np.array(l['c']),l['k']))
nn=torch.rand(1,1,24,24,24,generator=torch.Generator().manual_seed(2)); nn=Fn.pad(nn,(0,1,0,1,0,1),mode='circular')
def noise(p,s):   # tiling value noise, p (...,3)
    g=torch.remainder(p/s/24,1)*2-1; return Fn.grid_sample(nn,g.reshape(1,-1,1,1,3),align_corners=True).reshape(p.shape[:-1])
def fbm(p): return .5*noise(p,.62)+.28*noise(p+7.3,.27)+.15*noise(p+3.1,.125)+.07*noise(p+1.7,.06)
GW,GH,NS=288,162,44; NEAR,FAR=.7,62.; ed=NEAR*(FAR/NEAR)**(np.arange(NS+1)/NS); jit=torch.rand(GH,GW,generator=torch.Generator().manual_seed(1))
def layers(f):
    M=S['M'][f]; F_=S['lens'][f]/36*GW; X,Y=np.meshgrid((np.arange(GW)+.5-GW/2)/F_,(GH/2-np.arange(GH)-.5)/F_); D=T_(np.stack([X,Y,-np.ones_like(X)],-1)@M[:3,:3].T); ln=D.norm(dim=-1); o=T_(M[:3,3]); inS=[];tr=[]; Tr=torch.ones(GH,GW); C=torch.zeros(GH,GW,3)
    rh,fu=S['r'][f][2],S['r'][f][0]; loc=[(rh+[.8,0,.6],T_([1.,.10,.04])*60),(fu,T_([1.,.36,.08])*110)] if f>=43 else []
    A0=torch.tensor(1.); w0=max(0.,1-abs(age[0]/1.5*2-1)); fine=D/ln[...,None]
    for k in range(NS):
        dz=ed[k+1]-ed[k]; ns=int(min(8,max(1,np.ceil(dz/.30)))); r=torch.zeros(GH,GW)
        for sb in range(ns):   # several thin samples inside a thick layer keep the billows clean
            z=ed[k]+dz*(sb+.5+.25*(jit-.5))/ns; p=o+D*z[...,None]; i=(p-org)/h-.5; ins=((i>-0.5)&(i<T_(N)-.5)).all(-1); r_=samp(d,i.permute(2,0,1))[0]*ins; mk=r_>.004
            if mk.any():
                im=i[mk]; de=0
                for a,w in ((uv[0],w0),(uv[1],1-w0)): de=de+w*fbm(samp(a,im.T[:,:,None,None])[:,:,0,0].T)
                q=torch.zeros(GH,GW); q[mk]=r_[mk]*((de-.37)*6.).clamp(0,2.8); r+=q/ns
        z=ed[k]+dz*.5; p=o+D*z; i=(p-org)/h-.5; ds=ln*dz
        hz=.0085*torch.exp(-p[...,2].clamp(0)/14)*(.45+1.1*noise(p-T_([.05*f,.02*f,0]),3.1)); sg=hz+KE*r
        E=T_([.030,.045,.070]).expand(GH,GW,3)*KA
        for lp,dr,co,e,c,kd in LT:
            v=p-T_(lp); q2=(v*v).sum(-1).clamp(.4); cs=(v@T_(dr))/q2.sqrt(); a=((cs-co)/(1-co)*1.7).clamp(0,1) if kd=='SPOT' else cs.clamp(0)
            a=a*((p[...,0]<-29.6).float() if lp[0]<-30 else (p[...,0]>-30.4).float())*((p[...,0]>28.6).float() if lp[0]>30 else 1.)
            cp=(fine*v).sum(-1)/q2.sqrt(); ph=(1-.2)/(1+.2-2*.447*cp).clamp(.05)**1.5; E=E+(KL*e*a*a*(3-2*a)/q2*ph)[...,None]*T_(c)
        for lp,c in loc: v=p-T_(lp); q2=(v*v).sum(-1).clamp(1.2); E=E+c/q2[...,None]*KF
        ip=(i+T_([0,0,2.5])).permute(2,0,1); sh=torch.exp(-1.2*(samp(d,ip)[0]+samp(d,ip+T_([0,0,3.])[:,None,None])[0]))*.8+.2; E=E*sh[...,None]
        t=torch.exp(-sg*ds); C=C+Tr[...,None]*(1-t)[...,None]*E; Tr=Tr*t; inS.append(C.clone()); tr.append(Tr.clone())
    return torch.stack(inS).numpy().astype(np.float16),torch.stack(tr).numpy().astype(np.float16)
KE,KA,KL,KF=[float(q) for q in os.environ.get('K','.8,.25,.055,.005').split(',')]; t0=time.time()
if os.environ.get('LOOK'):
    for f in SHOW: q_=np.load(f'/root/env/S/{f}.npz'); d=torch.tensor(q_['d']).float(); uv=[torch.tensor(q_['a']).float(),torch.tensor(q_['b']).float()]; age=list(q_['age']); t1=time.time(); c,tr=layers(f); np.savez(f'{OUT}/{f:04d}.npz',c=c,t=tr,ed=ed.astype(np.float32)); print(f,round(time.time()-t1,1),c.max(),tr[-1].min())
    sys.exit()
for f in range(*F):
    for sub in (0,.5):
        t=f+sub; j=min(max(f-f0,0),len(P)-1)
        for e in ev:
            if t<=e[0]<t+.5:
                if len(e)==5: splat(e[1],e[2],e[3],e[4],.8)
                else:   # ring of dust pressed out along the floor
                    for a in np.arange(8)*np.pi/4+rng.uniform(0,.7): n=np.array([np.cos(a),np.sin(a),.12]); splat(e[1]+n*e[2]*.7,e[2]*.45,e[3]*.7,n*min(4.,e[5]*.7+.6),.8)
        sp=np.linalg.norm(V[j],axis=1)
        for k in np.where((sp>1.5)&(mv[j]>.1))[0]:   # flying stones trail powder and drag the air
            pk=P[j,k,:3]+V[j,k]*sub/24; ag=f-tb[k]; splat(pk,size[k]*.9,.16*np.exp(-ag/9)*min(1,size[k]*2),V[j,k],.45)
        sq=np.linalg.norm(VQ[j],axis=1)
        for k in np.where(sq>4)[0][::3]: splat(q[j,k]+VQ[j,k]*sub/24,.3,.03*np.exp(-max(0,f-float(Q['rel'][k]))/8),None)
        for R_ in (S['r'],S['w']):
            for a in range(3): vv=(R_[min(f+1,240),a]-R_[f,a])*24; splat(R_[f,a]+vv*sub/24,1.35 if R_ is S['r'] else .9,0.,vv,.9)
        if f>=43 and W_=='A' and f<100 and sub==0 and rng.random()<.6: splat(np.array([xw+.3,rng.uniform(-2.4,2.6),rng.uniform(3.8,5.4)]),.3,.5,np.array([.2,0,-1.2]),.6)   # crumbs still trickle from the torn edge
        # vorticity confinement
        g=lambda a,ax:(torch.roll(a,-1,ax)-torch.roll(a,1,ax))/(2*h); w=torch.stack([g(u[2],1)-g(u[1],2),g(u[0],2)-g(u[2],0),g(u[1],0)-g(u[0],1)]); wn=w.norm(dim=0); n=torch.stack([g(wn,0),g(wn,1),g(wn,2)]); n=n/(n.norm(dim=0)+1e-3); u+=torch.cross(n,w,dim=0).clamp(-60,60)*(.22*h*DT*4)
        u[2]-=(d[0]*.25).clamp(0,.5)*DT; u=project(u)
        cl=hole>t; u[:,kx:kx+3]*=~cl; u[:,:, :1]*=.5; u[:,:,-1:]*=.5
        b=I-u*DT/h; b[0].clamp_(0,nx-1); b[1].clamp_(0,ny-1); b[2].clamp_(0,nz-1); al=samp(torch.cat([u,d,uv[0],uv[1]]),b); u=al[:3]*.994; d=al[3:4]*.9965; uv=[al[4:7],al[7:10]]; d[:,kx:kx+2]*=~cl
        for a in (0,1):
            age[a]+=DT
            if age[a]>1.5: age[a]-=1.5; uv[a]=Pw.clone()
    if SHOW and f in SHOW: os.makedirs('/root/env/S',exist_ok=True); np.savez(f'/root/env/S/{f}.npz',d=d.half().numpy(),a=uv[0].half().numpy(),b=uv[1].half().numpy(),age=np.array(age))
    if SHOW is None or f in SHOW: c,tr=layers(f); np.savez(f'{OUT}/{f:04d}.npz',c=c,t=tr,ed=ed.astype(np.float32))
    if f%8==0: print(f,'dust',round(float(d.sum()),1),'max',round(float(d.max()),2),'air',round(float(u.abs().max()),1),round(time.time()-t0),flush=True)
