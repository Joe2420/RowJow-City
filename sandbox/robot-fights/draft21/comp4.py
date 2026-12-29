"""comp4.py f.. : final picture = new hall (Cycles) + the approved robots of version two (same pose, same camera, so their pixels are kept) + simulated smoke + sparks + exact motion blur"""
import sys; FS=list(map(int,sys.argv[1:])); sys.argv=['x','a','b','0']; sys.path[:0]=['/root/f2/t2']
import cv2,numpy as np,os,dust
from tone import tone
from chore import *
R_,V_=os.environ.get('RD','/root/env/R'),'/root/env/V'; OUT=os.environ.get('OD','/root/fn/f3'); os.makedirs(OUT,exist_ok=True); W,H=1280,720; h,w=576,1024; EX=1.35
inv=lambda v:(lambda y:(-(.59*y-.03)-np.sqrt(np.maximum((.59*y-.03)**2-4*(2.43*y-2.51)*.14*y,0)))/(2*(2.43*y-2.51)))(np.clip(v,0,.985)**2.2)
SP=dust.SPK; yy,xx=np.mgrid[0:h,0:w].astype(np.float32); B=lambda a,s:cv2.GaussianBlur(a.astype(np.float32),(0,0),s)
import json
MO_=json.load(open('/root/env/mo.json')); ISBAR=np.zeros(9000,np.float32); ISPL=np.zeros(9000,np.float32)
for i_,(n_,m_) in enumerate(MO_): ISBAR[i_+1]=n_.split('.')[0]=='rb'; ISPL[i_+1]=n_.split('.')[0]=='plate'
def robots(f,c,d):   # keep the finished robot pixels, let the new lamps only shift their broad brightness; parts that old stones hid come from the render
    o=inv(cv2.imread(f'/root/fn/o2/{f:04d}.png')[...,::-1].astype(np.float32)/255).astype(np.float32); p_=f'/root/fn/id/{f:04d}.npy'; I=np.load(p_) if os.path.exists(p_) else np.zeros((h,w),int)
    for k,n in ((1,'r'),(2,'w')):
        a=d[n].astype(np.float32)/255
        if a.max()<.5: continue
        core=(a>.97)&(I==k); keep=cv2.erode(core.astype(np.uint8),np.ones((3,3)))
        if keep.sum()<60: continue
        lum=lambda q:q@np.array([.3,.55,.15],np.float32); g=keep.astype(np.float32); s=26; den=B(g,s)+1e-3; lo=B(np.minimum(lum(o),.6)*g,s)/den; lr=B(np.minimum(lum(c),.6)*g,s)/den; gn=np.clip(((lr+.02)/(lo+.02))**.32,.8,1.7)
        x=o*gn[...,None]; co=B(np.minimum(o,.6)*g[...,None],40)/(B(g,40)+1e-3)[...,None]; cr=B(np.minimum(c,.6)*g[...,None],40)/(B(g,40)+1e-3)[...,None]; ti=np.clip(((cr+.01)/(cr@np.array([.3,.55,.15],np.float32)+.01)[...,None])/((co+.01)/(co@np.array([.3,.55,.15],np.float32)+.01)[...,None]),.5,1.8)**.6; x=x*ti
        cc=c*np.clip(((lo*gn+.012)/(lr+.012)),.5,2.)[...,None]   # render pixels brought to the painted level
        dt=cv2.distanceTransform(keep,cv2.DIST_L2,3); in_=cv2.distanceTransform((a>.5).astype(np.uint8),cv2.DIST_L2,3); m=np.clip(np.where(dt+1.5>=in_-2.5,dt,dt/7.),0,1).astype(np.float32); m=np.minimum(B(m,.8),1)*a*(.3 if f>=190 else 1.); gl=np.clip((x[...,0]/(x[...,2]+.004)-1.5)*1.5,0,1)[...,None]; lx=(x@np.array([.3,.55,.15],np.float32))[...,None]; x=x*(.45+.55*gl)+lx*np.array([.93,1.,1.10],np.float32)*(.55*(1-gl)); c=c*(1-a[...,None])+a[...,None]*(cc*(1-m[...,None])+x*m[...,None])
    return c
def smoke(f,z):
    v=np.load(f'{V_}/{f:04d}.npz'); C,T,ed=v['c'].astype(np.float32),v['t'].astype(np.float32),v['ed']; n=len(C); C=np.concatenate([C[:1]*0,C]); T=np.concatenate([T[:1]*0+1,T]); C=np.stack([cv2.resize(q,(w,h),interpolation=cv2.INTER_CUBIC) for q in C]); T=np.stack([cv2.resize(q,(w,h),interpolation=cv2.INTER_CUBIC) for q in T]); k=np.clip(np.log(np.maximum(z,ed[0])/ed[0])/np.log(ed[-1]/ed[0])*n,0,n-1e-3); i=k.astype(int); a=(k-i)[...,None]; Y,X=np.mgrid[0:h,0:w]; Cz=C[i,Y,X]*(1-a)+C[i+1,Y,X]*a; Tz=T[i,Y,X]*(1-a[...,0])+T[i+1,Y,X]*a[...,0]
    q=np.ones((3,3)); ed_=B((cv2.dilate(z,q)/np.maximum(cv2.erode(z,q),.05)>1.08).astype(np.float32),.6)[...,None]; ed_=np.clip(ed_*1.5,0,1); Tz=Tz[...,None]; return Cz*(1-ed_)+B(Cz,1.)*ed_,Tz*(1-ed_)+B(Tz,1.)[...,None]*ed_
def blur(im,fl,z,SH=.26,n=17):   # reconstruction blur: moving things smear past their own edge, what stands behind stays sharp
    fl=np.stack([cv2.medianBlur(fl[...,i].astype(np.float32),5) for i in (0,1)],-1)*SH; sp=np.linalg.norm(fl,axis=2); k=np.minimum(1,60/np.maximum(sp,1e-3)); fl=fl*k[...,None]; sp=sp*k; TL=16
    gh,gw=h//TL,w//TL; q=fl.reshape(gh,TL,gw,TL,2).transpose(0,2,1,3,4).reshape(gh,gw,-1,2); j=np.linalg.norm(q,axis=3).argmax(2); mt=np.take_along_axis(q,j[...,None,None],2)[:,:,0]; best=mt.copy()
    for R in (1,2):
        for dy in range(-R,R+1):
            for dx in range(-R,R+1):
                s_=np.roll(np.pad(mt,((3,3),(3,3),(0,0))),(dy,dx),(0,1))[3:-3,3:-3]; l=np.linalg.norm(s_,axis=2); u=(l>np.linalg.norm(best,axis=2))&(l>16*(R-1)*1.4); best[u]=s_[u]
    fm=cv2.resize(best.astype(np.float32),(w,h),interpolation=cv2.INTER_LINEAR); lm=np.linalg.norm(fm,axis=2); wt=1/np.maximum(sp,.7); acc=im*wt[...,None]; W_=wt.copy(); rg=np.random.default_rng(1).uniform(-.5,.5,(h,w)).astype(np.float32)
    zl=np.log(np.maximum(z,.1))
    for i in range(n):
        t=((i+.5+rg*.9)/n-.5); X_=xx+fm[...,0]*t; Y_=yy+fm[...,1]*t; ds=np.abs(t)*lm; r=lambda a:cv2.remap(a,X_.astype(np.float32),Y_.astype(np.float32),1,borderMode=cv2.BORDER_REPLICATE); s2=r(sp.astype(np.float32)); zq=r(zl); fr=np.clip(1+(zl-zq)*12,0,1); bk=np.clip(1+(zq-zl)*12,0,1); cone=lambda v:np.clip(1-ds/np.maximum(v*.5,.35),0,1)
        w_=fr*cone(s2)/np.maximum(s2,.7)+bk*cone(sp)/np.maximum(sp,.7)+np.clip(1.2-ds/np.maximum(np.minimum(s2,sp)*.5,.35),0,1)*2/np.maximum(np.maximum(s2,sp),.7)*(np.abs(zl-zq)<.08); acc=acc+r(im)*w_[...,None]; W_+=w_
    return (acc/W_[...,None]).astype(np.float32)
def frame(f):
    d=np.load(f'{R_}/{f:04d}.npz'); c=d['c'].astype(np.float32); z=d['z'].astype(np.float32); c=robots(f,c,d); ix=d['i'].astype(int); bar=B(ISBAR[ix],.6)[...,None]; pl=B(ISPL[ix],.6)[...,None]; ly=c@np.array([.3,.55,.15],np.float32); c=c*(1-bar)+ly[...,None]*np.array([.55,.36,.26],np.float32)*bar; c=c*(1-.42*pl); sl=B((ix==1297).astype(np.float32),.6)[...,None] if 216<=f<=232 else 0.; c=c*(1+4.5*sl*(1-np.clip(ly[...,None]/.12,0,1))); C,T=smoke(f,z); ra=B(np.maximum(d['r'],d['w'])/255.,1.5)[...,None]; T2=T+(1-T)*.35*ra; x=c*T2+C*(1-.35*ra)
    if any(0<f-q[0]<=q[3] for q in SP): dust.PU=[]; bl=x*0; dust.SPKL=np.zeros((h,w,3),np.float32); a=SPARK(f,z); x=x+a
    x=blur(x,d['fl'].astype(np.float32),z); return x
def SPARK(f,z):
    pr,F=dust.camera(f,w,h); lay=np.zeros((h,w,3),np.float32)
    for t,p,v,life in SP:
        a=f-t
        if a<=0 or a>life: continue
        dt=a/24; q=p+v*dt-np.array([0,0,4.9*dt*dt]); q0=p+v*(dt-.022)-np.array([0,0,4.9*(dt-.022)**2])
        if q[2]<0: continue
        X,Y,D,_=pr(q); X0,Y0,D0,_=pr(q0)
        if D<.5 or not(0<=X<w and 0<=Y<h) or z[int(Y),int(X)]<D-.3: continue
        cv2.line(lay,(int(X0*4),int(Y0*4)),(int(X*4),int(Y*4)),tuple(map(float,np.array([3.6,1.5,.42])*(1-a/life)*2)),max(1,int(F*.007/D)),cv2.LINE_AA,2)
    return lay+B(lay,4)*1.2
def grade(x,f):
    x=x*EX*(1.25 if 94<=f<113 else 1.45 if 113<=f<154 else 1.15 if 154<=f<190 else 1.12 if f<94 else 1.0); s=cv2.resize(x,(w//4,h//4),interpolation=cv2.INTER_AREA); br=np.minimum(np.maximum(s-.8,0),4); x=x+cv2.resize(B(br,3.4)*.22+B(br,14)*.12,(w,h)); vy,vx=np.mgrid[-1:1:h*1j,-1:1:w*1j]; x=x*(1-.30*np.clip(vx*vx*.6+vy*vy*.45,0,1))[...,None]; y=tone(x); y=y**(.93 if f<94 else 1.) if f>=50 else y; l=y.mean(2,keepdims=True); y=np.clip(l+(y-l)*1.06,0,1); y=np.clip((y-.022)/.978,0,1); y=y+.45*(y-.5)*y*(1-y)*2*(1-y*.3)*np.where(y<.5,1.6,.9); o=cv2.resize(y.astype(np.float32),(W,H),interpolation=cv2.INTER_LANCZOS4); o=o+.35*(o-B(o,1.1)); return (o*255+np.random.default_rng(f).normal(0,2.4,(H,W,1))).clip(0,255).astype(np.uint8)[...,::-1]
if __name__=='__main__':
    for f in FS: cv2.imwrite(f'{OUT}/{f:04d}.png',grade(frame(f),f)); print(f,flush=True)
