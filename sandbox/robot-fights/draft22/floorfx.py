"""what tons of iron do to a dusty floor: pressed prints, a rim of pushed dust, hairline cracks, and dust that rolls out from under the foot"""
import numpy as np,cv2
import walk
from walk import STEPS,LEGS,ev
RS=np.random.default_rng(4); S=512; EXT=2.6
_y,_x=np.mgrid[0:S,0:S]/S*EXT-EXT/2
def fbm(seed,n=6):
    r=np.random.default_rng(seed); a=0
    for i in range(n): k=2**(i+2); a=a+cv2.resize(r.normal(0,1,(k,k)).astype(np.float32),(S,S),interpolation=cv2.INTER_CUBIC)*.6**i
    return a/a.std()
def tile(seed,crack,front):
    n1,n2=fbm(seed),fbm(seed+50); an=np.arctan2(_y,_x); r=np.hypot(_x,_y)/(.47 if front else .43)*(1+.05*np.cos(4*an+seed)); r=r+n1*.035
    inn=1/(1+np.exp((r-1)*26)); rim=np.exp(-((r-1.10)/.10)**2)*(.75+.35*n2); out=np.exp(-np.maximum(r-1.1,0)*2.2)*(r>1.05); ray=np.clip(fbm(seed+9)[:, :]*.5+.5,0,1)
    m=1-.28*inn*(1+.25*n2)+.20*rim+.09*out*(ray-.35)
    if crack:
        g=np.random.default_rng(seed+99); c=np.zeros((S*2,S*2),np.float32)
        for k in range(g.integers(4,7)):
            a=g.uniform(0,2*np.pi); p=np.array([np.cos(a),np.sin(a)])*.40; L=g.uniform(.25,.85); q=0; w=g.uniform(.006,.012)
            while q<L:
                a+=g.normal(0,.34); d=g.uniform(.03,.08); p2=p+np.array([np.cos(a),np.sin(a)])*d; f=lambda z:tuple(int(v) for v in ((z+EXT/2)/EXT*S*2*16)); cv2.line(c,f(p),f(p2),float(min(1,1.3*(1-q/L)+.15)),max(1,int(round(w*(1-.6*q/L)/EXT*S*2))),cv2.LINE_AA,4); p=p2; q+=d
        c=cv2.resize(c,(S,S),interpolation=cv2.INTER_AREA); m=m*(1-.62*np.clip(c*1.2,0,1))
    return m.astype(np.float32)
PR=[]
for i,l in enumerate(LEGS):
    for k,e in enumerate(ev[l]): PR.append((e[0],e[2],tile(i*10+k+1,e[0]>0 and l[0]=='F' or (e[0]>0 and k%2==1),l[0]=='F')))
def prints(P,f):
    m=np.ones(P.shape[:2],np.float32)
    for t,p,T in PR:
        if f<t: continue
        u,v=(P[...,0]-p[0]+EXT/2)/EXT*S,(P[...,1]-p[1]+EXT/2)/EXT*S; w=min(1.,(f-t+1)/3.); m*=1+(cv2.remap(T,u.astype(np.float32),v.astype(np.float32),1,borderMode=cv2.BORDER_CONSTANT,borderValue=1.)-1)*w
    return m
SPR=[]
for k in range(8):
    n=cv2.resize(fbm(300+k,5),(128,128)); y,x=np.mgrid[-1:1:128j,-1:1:128j]; r=np.hypot(x,y); SPR.append((np.clip(1-r,0,1)**1.3*np.clip(.62+.42*n,0,1.6)).astype(np.float32))
PF=[]
for i,(t,l,p) in enumerate(STEPS):
    g=np.random.default_rng(700+i); N=46 if l[0]=='F' else 34
    for k in range(N): a=g.uniform(0,2*np.pi); PF.append((t+g.uniform(0,2.5),p+np.array([np.cos(a),np.sin(a),0])*.42,np.array([np.cos(a),np.sin(a),0])*g.uniform(.5,1.9),g.uniform(.10,.42),g.uniform(.10,.20),g.uniform(.35,.75),g.uniform(1.0,2.6),g.uniform(.5,1.)*(1. if l[0]=='F' else .7),g.integers(8),g.uniform(0,360)))
def dust(f,M,fov,W,Z,gain=.5):
    H=W*9//16; T=np.ones((H,W),np.float32); V=np.linalg.inv(M); F=W/2/np.tan(fov/2)
    for t,p,v,up,r0,r1,life,al,k,ro in PF:
        q=(f-t)/24.
        if q<0 or q>life*1.6: continue
        d=(1-np.exp(-q*3.2))/3.2; w=p+v*d*1.6; h=up*(1-np.exp(-q*1.6))+.04; w=np.array([w[0],w[1],h]); r=r0+(r1-r0)*(1-np.exp(-q*1.5)); a=al*gain*min(1,q*14)*np.exp(-q/life*2.0)
        c=V@np.r_[w,1]; z=-c[2]
        if z<.5: continue
        x,y=W/2+c[0]/z*F,H/2-c[1]/z*F; R=r/z*F; n=int(R*2)+2
        if n<4: continue
        s=cv2.warpAffine(SPR[k],cv2.getRotationMatrix2D((64,64),ro+q*14,n/128),(128,128)) if False else cv2.resize(cv2.warpAffine(SPR[k],cv2.getRotationMatrix2D((64,64),ro+q*14,1),(128,128)),(n,int(n*.8)))
        x0,y0=int(x-n/2),int(y-s.shape[0]/2); a0,b0=max(0,x0),max(0,y0); a1,b1=min(W,x0+n),min(H,y0+s.shape[0])
        if a1<=a0 or b1<=b0: continue
        zz=Z[b0:b1,a0:a1]; vis=np.clip((zz-(z-r*.6))/(r*1.2),0,1); T[b0:b1,a0:a1]*=1-np.clip(s[b0-y0:b1-y0,a0-x0:a1-x0]*a*vis,0,.9)
    return (1-cv2.GaussianBlur(T,(0,0),W/900))[...,None],None
