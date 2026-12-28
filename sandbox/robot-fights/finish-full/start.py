"""start.py f src... : first picture of a shot = hall carried over from pictures already painted + graded render"""
import sys,cv2,numpy as np
from warp import *
f=int(sys.argv[1]); src=[int(q) for q in sys.argv[2:]]
K=134; k0=cv2.imread('/root/fn/key134.png').astype(np.float32); r0=rough(134); d=np.load(f'{F}k134_0134.npz'); 
def robo(f): # robots are the only near-black metal: mask from the render's own object pass
    return np.load(f'/root/fn/rob/{f:04d}.npy')
def curve(r,a,b):
    o=np.zeros_like(r)
    for c in range(3): o[...,c]=np.interp(r[...,c],a[c],b[c])
    return o
def learn(m):
    qs=np.linspace(.5,99.7,30); return [np.maximum.accumulate(np.percentile(r0[...,c][m],qs)+np.arange(30)*1e-3) for c in range(3)],[np.percentile(k0[...,c][m],qs) for c in range(3)]
R0=robo(134); r=rough(f); Rf=robo(f); z=np.load(f'/root/fn/tex/{f:04d}.npz')['z']; g=curve(r,*learn(~R0&(d['z']<400))); g[Rf]=curve(r,*learn(R0))[Rf]; g[z>400]=(60,44,30)
o=np.zeros((576,1024,3));t=np.zeros((576,1024,1))
for i,k in enumerate(src):
    a,m=warp(k,f,cv2.imread(f'/root/fn/key{k}.png').astype(np.float32)); m=m*(~cv2.dilate(Rf.astype(np.uint8),np.ones((5,5))).astype(bool))[...,None]*(~moving(k,f))[...,None]
    kr=warp(k,f,robo(k).astype(np.float32)[...,None].repeat(3,2))[0][...,:1] if k>43 else 0; m=m*(kr<.02); w=m*(1. if i==0 else 1e-2); o=o+a*w; t=t+w
m=np.clip(t,0,1); m[m<.5*(len(src)>1)]*=1; c=np.where(t>.004,1.,0.)*np.clip(t*100 if len(src)>1 else t,0,1); o=o/np.maximum(t,1e-6)
s=(~Rf)&(z<400); w=(c[...,0]>.9)&s; g2=local(g,o.astype(np.float32),w,22) if w.sum()>2000 else g; g[s]=g2[s]
cv2.imwrite(f'/root/fn/i{f}.png',(o*c+g*(1-c)).clip(0,255).astype(np.uint8)); print(f,'carried',c.mean())
