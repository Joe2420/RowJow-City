"""endfix.py : last second: rhino from its own clean front picture, surroundings calmed to the look of key 218"""
import cv2,numpy as np
from warp import *
L=lambda p:cv2.imread(p).astype(np.float32); fe=lambda m,s:cv2.GaussianBlur(m.astype(np.float32),(0,0),s)[...,None]; W=lambda n,a:cv2.imwrite(n,a.clip(0,255).astype(np.uint8))
def calm(k,g):
    l=k.mean(2,keepdims=True); c=l*np.array([1.13,1.,.9],np.float32)+(k-l)*.42; n=.74*(np.maximum(l,2)/140)**.12; lo=cv2.GaussianBlur(c,(0,0),1.2); return (lo+(c-lo)*.7)*n
def put(f,src,m2=None):
    I=np.load(f'/root/fn/id/{f:04d}.npy'); g=I==1; k=calm(L(f'/root/fn/k0/key{f}.png'),g); w=fe(g,.8); o,m=src; W(f'/root/fn/key{f}.png',k*(1-w)+o*w); return m[...,0][g].mean()
t=L('/root/fn/out/r15/239_t5.png'); I=np.load('/root/fn/id/0239.npy'); g=I==1; R=rough(239); l=t.mean(2); y,x=np.mgrid[0:576,0:1024]
bad=g&(l>42)&(t[...,0]>t[...,2]*1.25)&((y>395)|(x<352)&(y>330)); bad=cv2.morphologyEx(bad.astype(np.uint8),cv2.MORPH_CLOSE,np.ones((9,9)))>0; bad=cv2.dilate(bad.astype(np.uint8),np.ones((9,9)))>0; bad&=g&(y>330)&~((x>372)&(x<468)&(y<438))
w=fe(bad,2.); st=R*1.35*np.array([1.15,1.,.92],np.float32)+5; t=t*(1-w)+st*w; h=L('/root/fn/hr_82.png'); hot=(h[...,2:3]>h[...,0:1]*1.5+18); red=(h[...,2:3]>h[...,1:2]*2.2)&hot; ll=h.mean(2,keepdims=True); yy=np.linspace(1.5,1.0,576)[:,None,None]; h=np.where(hot,h*np.where(red,1.25,1.2),(h*.6+ll*np.array([1.2,1.,.84],np.float32)*.4)*yy)
c=cv2.resize(h.astype(np.float32),(480,270),interpolation=cv2.INTER_AREA); C=t.copy(); C[146:416,250:730]=c; e=np.zeros((576,1024),np.float32); e[100:404,250:730]=1; e=cv2.GaussianBlur(e,(1,31),6)[...,None]; t=t*(1-e)+C*e
print('x',put(239,(t,np.ones((576,1024,1)))))
K=L('/root/fn/key239.png'); r=lambda f:rough(f)
def carried(f,K,Kn,alt):
    o,m=warp(Kn,f,K); I=np.load(f'/root/fn/id/{f:04d}.npy'); g=I==1; q=alt.copy(); w=(m[...,0]>.9)&g; q[g]=local(alt,o,w,30)[g]; return o*m+np.minimum(q,alt*1.3+4)*(1-m),m
s=L('/root/fn/out/r15/232_t5.png'); a=carried(232,K,239,r(232)*1.35+4); print(put(232,a))
a=carried(225,L('/root/fn/key232.png'),232,r(225)*1.35+4); print(put(225,a))
v=lambda n:cv2.imread(n); W('/root/fn/w.jpg',np.vstack([np.hstack([v('/root/fn/key239.png'),v('/root/fn/key232.png')]),np.hstack([v('/root/fn/key225.png'),cv2.resize(v('/root/fn/key239.png')[150:480,260:848],(1024,576))])]).astype(np.float32))
