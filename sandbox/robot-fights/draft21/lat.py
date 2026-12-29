"""lat.py : the steel columns and the platform beam as soft-stiff lattices of points (position based dynamics, 40 steps a frame). Steel gives elastically up to its yield strain, then stays bent. Horn, head and body of the rhino push them. Writes steel.npz: lattice points per frame"""
import numpy as np,sys
from chore import *
FPS=24; SUBS=48; dt=1/FPS/SUBS; F0,F1=204,241; g=np.array([0,0,-9.81])
class Bar:
    """a beam as a chain of square frames; w,h half size of the lattice, L length, axis along d"""
    def __init__(s,p0,d,u,L,n,w,h,mass,yld,name):
        s.name=name; s.n=n; d,u=np.array(d,float),np.array(u,float); v=np.cross(d,u); s.X=np.array([np.array(p0)+d*L*i/(n-1)+u*a*w+v*b*h for i in range(n) for a,b in((-1,-1),(1,-1),(1,1),(-1,1))]); s.V=np.zeros_like(s.X); s.w=np.full(len(s.X),1/(mass/len(s.X))); s.m=mass/len(s.X); E=[]
        for i in range(n):
            q=4*i; E+=[(q+a,q+b,0) for a,b in((0,1),(1,2),(2,3),(3,0),(0,2),(1,3))]
            if i<n-1: E+=[(q+a,q+4+a,1) for a in range(4)]+[(q+a,q+4+(a+1)%4,2) for a in range(4)]+[(q+(a+1)%4,q+4+a,2) for a in range(4)]+[(q,q+6,2),(q+1,q+7,2),(q+2,q+4,2),(q+3,q+5,2)]
            if i<n-2: E+=[(q+a,q+8+a,3) for a in range(4)]
        E=np.array(E); s.E=E[:,:2]; s.kind=E[:,2]; s.L0=np.linalg.norm(s.X[s.E[:,0]]-s.X[s.E[:,1]],axis=1); s.L1=s.L0.copy(); s.y=yld; s.pin={}
        col=np.full(len(E),-1)   # colours: joints that share no point are solved together
        for i,(a,b) in enumerate(s.E):
            used=set(col[:i][(s.E[:i]==a).any(1)|(s.E[:i]==b).any(1)]); c=0
            while c in used: c+=1
            col[i]=c
        s.G=[np.where(col==c)[0] for c in range(col.max()+1)]
def seg(A,B,P):
    d=B-A; t=np.clip(((P-A)@d)/(d@d),0,1); q=A+t[:,None]*d; return q,np.linalg.norm(P-q,axis=1)
def caps(f):
    o=R.solve(rhino(f)); W=lambda p,x:(o[p]@np.array([*x,1.]))[:3]
    hd='head'; return [(W(hd,(.3,0,0)),W(hd,(2.0,0,.0)),.55),(W(hd,(1.9,0,.15)),W(hd,(2.35,0,1.25)),.17),(W('neck',(-.2,0,0)),W('neck',(1.,0,0)),.95),(W('chest',(-.6,0,.15)),W('chest',(1.3,0,.25)),1.42),(W('hip',(-2.2,0,.1)),W('hip',(0,0,.1)),1.32)]
def run():
    B=[]; x=COLX
    for k,y in enumerate((-.72,.85)): b=Bar((x,y,.02),(0,0,1),(1,0,0),9.05,46,.21,.21,1750,.0022,f'C{k}'); b.pin={i:b.X[i].copy() for i in range(4)}; B.append(b)
    top=Bar((x+.1,-5.5,9.62),(0,1,0),(1,0,0),11.,45,.25,.5,3300,.0025,'D'); B.append(top)
    side=[i for i in range(8)]+[len(top.X)-1-i for i in range(8)]; top.pin={i:top.X[i].copy() for i in side}   # beam ends rest on brackets of the hall frame
    link=[]
    for k,b in enumerate(B[:2]):   # column heads bolted to the beam
        for i in range(4): a=len(b.X)-1-i; j=int(np.argmin(np.linalg.norm(top.X-b.X[a],axis=1))); link.append([k,a,j,top.X[j]-b.X[a],True])
    deck=[Slab((x+.1+sx*1.55,-4.6+1.55*j,9.98+.12),1.5,.74,.05,480) for sx in(-1,1) for j in range(7)] if 0 else []
    out={b.name:[] for b in B}; log=[]; C0=caps(F0)
    torn=[1e9,1e9]; base=[True,True]; ends=[True,True]
    for f in range(F0,F1):
        for b in B: out[b.name].append(b.X.copy())
        C1=caps(f+1)
        for s in range(SUBS):
            q=(s+1)/SUBS; q0=s/SUBS; C=[(a*(1-q)+a1*q,b*(1-q)+b1*q,r,((a1-a)+(b1-b))/2*FPS) for (a,b,r),(a1,b1,_) in zip(C0,C1)]; Pp=[]
            for b in B: b.V+=g*dt; b.V*=.9995; Pp.append(b.X.copy()); b.X=b.X+b.V*dt
            for it in range(14):
                for bi,b in enumerate(B):
                    for G in b.G:
                        i,j=b.E[G,0],b.E[G,1]; d=b.X[i]-b.X[j]; l=np.linalg.norm(d,axis=1); c=(l-b.L1[G])/np.maximum(l,1e-9)*.5; m=d*c[:,None]; b.X[i]-=m; b.X[j]+=m
                    for i,p in b.pin.items(): b.X[i]=p
                for L in link:
                    if L[4]: a=B[L[0]]; e=B[2].X[L[2]]-a.X[L[1]]-L[3]; a.X[L[1]]+=e*B[2].m/(a.m+B[2].m)*.9; B[2].X[L[2]]-=e*a.m/(a.m+B[2].m)*.9
                for b in B:
                    for A_,B_,r,v in C:
                        p,di=seg(A_,B_,b.X); h=di<r+.05
                        if h.any(): nn=(b.X[h]-p[h])/np.maximum(di[h],1e-6)[:,None]; b.X[h]=p[h]+nn*(r+.05)
                    lo=b.X[:,2]<.03; b.X[lo,2]=.03
            for bi,b in enumerate(B):   # yielding: past the elastic limit the joint keeps its new length
                l=np.linalg.norm(b.X[b.E[:,0]]-b.X[b.E[:,1]],axis=1); e=(l-b.L1)/b.L0; k=np.abs(e)>b.y; b.L1[k]+=(e[k]-np.sign(e[k])*b.y)*b.L0[k]*.5; b.L1=np.clip(b.L1,b.L0*.80,b.L0*1.15)
                b.V=(b.X-Pp[bi])/dt; lo=b.X[:,2]<.035; b.V[lo,:2]*=np.exp(-dt*9); b.V[lo,2]=np.maximum(b.V[lo,2],0)*.2
                sp=np.linalg.norm(b.V,axis=1); k=sp>16; b.V[k]*=(16/sp[k])[:,None]
            for k in (0,1):   # welds: foot tears when the lattice above it is pulled hard enough
                b=B[k]
                if base[k]:
                    st=np.linalg.norm(b.X[4:8].mean(0)-b.X[:4].mean(0))/(9.05/45)-1; tilt=np.linalg.norm((b.X[4:8].mean(0)-b.X[:4].mean(0))[:2])/(9.05/45)
                    if st>.035 or tilt>.30: base[k]=False; b.pin={}; log.append((round(f+q,1),f'foot {k} torn'))
                for L in link:
                    u_=b.X[-4:].mean(0)-b.X[-12:-8].mean(0); bend=np.linalg.norm(u_[:2])/np.linalg.norm(u_)
                    if L[0]==k and L[4] and (np.linalg.norm(B[2].X[L[2]]-b.X[L[1]]-L[3])>.05 or not base[k] and bend>.10 or k==1 and torn[0]<1e8 and abs(B[2].X[8:12,2].mean()-B[2].X[-12:-8,2].mean())>.09):
                        for M_ in link:
                            if M_[0]==k: M_[4]=False
                        log.append((round(f+q,1),f'head {k} torn')); torn[k]=f+q; break
            sag=[abs(B[2].X[12,2]-9.62),abs(B[2].X[-13,2]-9.62)]
            for k in (0,1):
                if ends[k]:
                    ii=list(B[2].pin)[:8] if k==0 else list(B[2].pin)[-8:]; ref=B[2].X[ii].mean(0); nx=B[2].X[8:12].mean(0) if k==0 else B[2].X[-12:-8].mean(0); st=np.linalg.norm(nx-ref); dz=abs(nx[2]-ref[2])
                    if f+q>min(torn)+(.3 if k==0 else 1.0): ends[k]=False; [B[2].pin.pop(i) for i in ii]; log.append((round(f+q,1),f'beam end {k} off its bracket, drop {dz:.3f}'))
        C0=C1
    print(log); return {k:np.array(v,np.float32) for k,v in out.items()},log
if __name__=='__main__':
    import time; t=time.time(); o,log=run(); np.savez('steel.npz',f0=F0,**o); print('time',round(time.time()-t))
    for k,v in o.items():
        c=v.reshape(len(v),-1,4,3).mean(2)
        for f in (212,220,228,235,240): i=f-F0; print(k,f,[tuple(float(q) for q in np.round(c[i,j],1)) for j in (0,len(c[0])//4,len(c[0])//2,3*len(c[0])//4,-1)])
