import cv2,numpy as np,os,shutil
from legs import leg
from warp import low,rough
b='/root/fn/key189_c.png'
if not os.path.exists(b): shutil.copy('/root/fn/key189.png',b)
k=cv2.imread(b).astype(np.float32); f=189; I=np.load('/root/fn/id/0189.npy'); y,x=np.mgrid[0:576,0:1024]; out=I!=1
hot=((k[...,2]>k[...,1]*1.3)|(k.max(2)>200))&out&(x>840)&(x<893)&(y>300)&(y<385); hot=cv2.dilate(hot.astype(np.uint8),np.ones((7,7)))>0; hot&=out
ok=(~cv2.dilate((hot|(I>0)).astype(np.uint8),np.ones((9,9))).astype(bool))&(x>760); L=low(k.mean(2,keepdims=True).repeat(3,2),ok,9)[...,:1]
r=rough(f); d=(cv2.GaussianBlur(k,(0,0),1)*0+np.random.default_rng(2).normal(0,1,(576,1024,1))*5); fillc=L*np.array([1.12,1.,.9],np.float32)+d
w=cv2.GaussianBlur(hot.astype(np.float32),(0,0),2)[...,None]*out[...,None]; k2=k*(1-w)+fillc*w
g=k2.mean(2,keepdims=True)*np.array([1.12,1.,.9],np.float32); s=np.clip((x-700)/60,0,1)[...,None]*(I==0)[...,None]*.8; k2=k2*(1-s)+g*s
for j,x0,x1,y0,xe,gn in ((1,500,640,325,625,1.35),(2,190,372,300,335,1.2)):
    a=np.clip((y-y0+18)/36,0,1)*np.clip((xe-x)/30+.5,0,1)*(x>x0-10)*(y<470)*(I==j); a=a*(~(k2[...,2]>k2[...,0]*1.6+25)); a=cv2.GaussianBlur(a.astype(np.float32),(0,0),1)[...,None]*(I>0)[...,None]
    t=r*gn; l=t.mean(2,keepdims=True); t=(t*.5+l*np.array([1.25,1.02,.8],np.float32)*.5)*np.where(l>60,(60+(l-60)*.35)/np.maximum(l,1),1)+4; k2=k2*(1-a)+t*a
cv2.imwrite('/root/fn/key189.png',k2.clip(0,255).astype(np.uint8))
c=lambda a,x,y,w=520:cv2.resize(a[y:y+w*9//16,x:x+w].clip(0,255).astype(np.uint8),(1000,562)); R=255*(r/255)**.6
cv2.imwrite('/root/fn/w.jpg',np.vstack([np.hstack([c(k,480,170),c(k2,480,170)]),np.hstack([c(k2,100,170),c(R,480,170)])]))
