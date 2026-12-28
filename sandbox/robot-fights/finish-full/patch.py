import cv2,numpy as np
from warp import *
a=cv2.imread('/root/fin/key138.png').astype(np.float32); k=cv2.imread('/root/fin/key131a.png'); o,m=warp(138,131,a); mv=cv2.dilate(moving(138,131).astype(np.uint8),np.ones((3,3)))>0
z=np.load(f'{F}k138_0131.npz')['z']; h=(m[...,0]<.95)&(z<400); h[395:]=False; h[:78]=False; h[:,:560]=False; h=cv2.dilate(h.astype(np.uint8),np.ones((9,9)))>0
# fill from wall pixels only: the robot and stones are masked too while filling
rb=cv2.dilate((mv&(z<14)).astype(np.uint8),np.ones((5,5)))>0; full=h|rb|mv; kk=low(k.astype(np.float32),~full,10); r=rough(131); hp=r/(low(r,~rb,10)+2); hp=np.clip(hp,.5,1.5)
g=k.astype(np.float32).mean(2); s=g/(low(g[...,None].repeat(3,2),~full,6)[...,0]+2); tx=1+cv2.GaussianBlur(np.random.default_rng(1).normal(0,1,(576,1024)).astype(np.float32),(0,0),.8)*.22
b=kk*hp*np.clip(tx,.6,1.5)[...,None]; w=cv2.GaussianBlur((h&~mv).astype(np.float32),(0,0),1.5)[...,None]*(~mv)[...,None]; cv2.imwrite('/root/fin/key131.png',(k*(1-w)+b*w).clip(0,255).astype(np.uint8))
