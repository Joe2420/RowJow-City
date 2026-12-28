"""warp.py: carry a finished key picture to another frame through the exact 3D positions"""
import numpy as np,cv2
F='/root/fin/pos/'
def warp(K,f,img):
    """img HxWx3 float at key K -> picture for frame f, confidence 0..1"""
    H,W=img.shape[:2]; d=np.load(f'{F}k{K}_{f:04d}.npz'); q=d['c']; far=d['z']>400; ok=(q.min(2)>.05)|far; P=q/.005-100; h0,w0=far.shape; cf=cam(f); fx=cf['lens']/36*w0; gx,gy=np.meshgrid(np.arange(w0)+.5-w0/2,h0/2-np.arange(h0)-.5); Pf=np.stack([gx/fx,gy/fx,-np.ones_like(gx)],-1)@look(cf)[:3,:3].T*500+cf['pos']; P=np.where(far[...,None],Pf,P)
    c=np.load(f'{F}cam{K}.npz'); M=c['M']; X=(P-M[:3,3])@M[:3,:3]; z=np.maximum(-X[...,2],1e-3); h,w=ok.shape; fl=float(c['lens'])/36*w; u=w/2+fl*X[...,0]/z-.5; v=h/2-fl*X[...,1]/z-.5; ok&=(-X[...,2]>.05)
    zk=np.load(f'{F}k{K}_{K:04d}.npz')['z']; u_=u.astype(np.float32); v_=v.astype(np.float32)
    # nearest surface near the point (max of a 3x3 min/max band) decides if it was visible in the key picture
    lo=cv2.remap(cv2.erode(zk,np.ones((3,3))),u_,v_,cv2.INTER_NEAREST,borderValue=-1); hi=cv2.remap(cv2.dilate(zk,np.ones((3,3))),u_,v_,cv2.INTER_NEAREST,borderValue=-1)
    ok&=np.where(far,hi>400,(z<hi*1.01+.06)&(z>lo*.99-.06))&(u>0)&(v>0)&(u<w-1)&(v<h-1)
    # stretched surfaces (seen edge-on in the key picture) are left to the repaint
    j=np.stack([np.hypot(cv2.Sobel(u_,5,1,0,ksize=3)/8,cv2.Sobel(v_,5,1,0,ksize=3)/8),np.hypot(cv2.Sobel(u_,5,0,1,ksize=3)/8,cv2.Sobel(v_,5,0,1,ksize=3)/8)]); jm=np.median(np.stack([cv2.medianBlur(j[0].astype(np.float32),5),cv2.medianBlur(j[1].astype(np.float32),5)]),0) if 0 else np.minimum(cv2.medianBlur(j[0].astype(np.float32),5),cv2.medianBlur(j[1].astype(np.float32),5)); ok&=jm>.34
    m=cv2.erode(ok.astype(np.uint8),np.ones((3,3))).astype(np.float32); edge=np.minimum.reduce([u,v,w-1-u,h-1-v]); m*=np.clip(edge/24,0,1)
    sx,sy=W/w,H/h; o=cv2.remap(img,cv2.resize(((u+.5)*sx-.5).astype(np.float32),(W,H)) if (W,H)!=(w,h) else u_,cv2.resize(((v+.5)*sy-.5).astype(np.float32),(W,H)) if (W,H)!=(w,h) else v_,cv2.INTER_LANCZOS4,borderMode=cv2.BORDER_REPLICATE)
    m=cv2.GaussianBlur(m,(0,0),1.5)*(m>0); return o,np.clip(m,0,1)[...,None]

import sys
from chore import cam
from tone import tone
def look(c):
    z=c['pos']-c['tgt']; z/=np.linalg.norm(z); x=np.cross((0,0,1),z); x/=np.linalg.norm(x); y=np.cross(z,x); M=np.eye(4); M[:3,0]=x; M[:3,1]=y; M[:3,2]=z; from chore import Rz; M=M@Rz(c['roll']); M[:3,3]=c['pos']; return M
def moving(K,f):
    d=np.load(f'{F}k{K}_{f:04d}.npz'); P=d['c']/.005-100; z=d['z']; h,w=z.shape; c=cam(f); M=look(c); fl=c['lens']/36*w; x,y=np.meshgrid(np.arange(w)+.5-w/2,h/2-np.arange(h)-.5); D=np.stack([x/fl,y/fl,-np.ones_like(x)],-1)
    A=np.linalg.norm(D*z[...,None]@M[:3,:3].T+M[:3,3]-P,axis=-1); B=np.linalg.norm(D/np.linalg.norm(D,axis=-1,keepdims=True)*z[...,None]@M[:3,:3].T+M[:3,3]-P,axis=-1); E=np.minimum(A,B)
    return (E>.12)&(z<400)
def rough(f): return (tone(np.load(f'/root/fin/tex/{f:04d}.npz')['c'],1.6)*255)[...,::-1].astype(np.float32)
G=lambda a,s:cv2.GaussianBlur(a.astype(np.float32),(0,0),s)
def low(o,w,s):
    w=w.astype(np.float32); a=0; n=0
    for k,e in ((s,1.),(s*3,3e-2),(s*10,1e-3)):
        g=G(w,k)[...,None]; a=a+e*G(o*w[...,None],k); n=n+e*g
    return a/(n+1e-6)
def local(r,o,w,s):
    """bring r to the local colour of o, measured where w>0; colour is followed only halfway"""
    a=low(o,w,s); b=low(r,w,s); k=(a+3)/(b+3); L=k.mean(2,keepdims=True); return r*np.clip(L*(k/L)**.85,.05,6)
def fill(r,o,m,mv,z):
    out=np.zeros_like(r); r=np.minimum(r,235)
    for g,p in ((mv,1.),(~mv,.75)):
        w=(m[...,0]>.9)&g
        if w.sum()<500: out[g]=r[g]; continue
        q=255*(r/255)**p; q=local(q,o,w,22 if p<1 else 30); q=(q.mean(2,keepdims=True)+.5)*np.clip((q+.5)/(q.mean(2,keepdims=True)+.5),.4,2.); out[g]=np.minimum(q,np.percentile(o[w],99))[g]
    fr=z>400; w=(m[...,0]>.9)&fr; out[fr]=low(o,w,12)[fr] if w.sum()>300 else np.array((34,24,16),np.float32); return cv2.GaussianBlur(out,(0,0),.6)
