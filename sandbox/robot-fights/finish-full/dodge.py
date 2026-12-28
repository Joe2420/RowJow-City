import cv2,numpy as np
from warp import *
L=lambda p:cv2.imread(p).astype(np.float32); fe=lambda m,s:cv2.GaussianBlur(m.astype(np.float32),(0,0),s)[...,None]
k=L('/root/fn/key189b.png'); t=L('/root/fn/out/r11/189_t4.png'); I=np.load('/root/fn/id/0189.npy'); x=np.mgrid[0:576,0:1024][1]
g=np.clip((x-690)/130,0,1)[...,None]*1.; b=k*(1-g*.7)+t*1.9*g*.7
w=fe(I>0,.7); a=b*(1-w)+np.clip(t*1.12,0,255)*w; cv2.imwrite('/root/fn/key189.png',a.clip(0,255).astype(np.uint8))
n=L('/root/fn/n182.png'); I2=np.load('/root/fn/id/0182.npy'); o1,m1=warp(175,182,L('/root/fn/key175.png')); o2,m2=warp(189,182,a)
rh=(I2==1)[...,None]; wf=(I2==2)[...,None]; w1=m1*np.where(rh,.05,1.); w2=m2*np.where(rh,1.,np.where(wf,1.,.0)); s=w1+w2; o=(o1*w1+o2*w2)/np.maximum(s,1e-5); m=np.clip(np.maximum(m1*np.where(rh,0,1),m2*(rh|wf)),0,1)
q=n.copy()
for z in (1,2,0):
    M=I2==z; q[M]=local(n,o,(m[...,0]>.9)&M,40)[M]; print(z,m[...,0][M].mean())
cv2.imwrite('/root/fn/key182.png',(o*m+q*(1-m)).clip(0,255).astype(np.uint8))
r=lambda n:cv2.imread('/root/fn/'+n+'.png'); cv2.imwrite('/root/fn/w.jpg',np.vstack([np.hstack([r('key182'),r('key189')]),np.hstack([r('key190'),r('key47')])]))
