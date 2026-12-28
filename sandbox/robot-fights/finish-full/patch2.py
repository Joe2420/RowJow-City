"""patch2.py K f : clean wall where the repaint drew outlines around areas the robot used to hide"""
import cv2,numpy as np,sys
from warp import *
K,f=map(int,sys.argv[1:]); a=cv2.imread(f'/root/fn/key{K}.png').astype(np.float32); k=cv2.imread(f'/root/fn/key{f}.png').astype(np.float32); o,m=warp(K,f,a); mv=cv2.dilate(moving(K,f).astype(np.uint8),np.ones((3,3)))>0
I=np.load(f'/root/fn/id/{f:04d}.npy') if os.path.exists(f'/root/fn/id/{f:04d}.npy') else np.zeros(mv.shape); mv|=cv2.dilate((I>0).astype(np.uint8),np.ones((3,3)))>0
d=np.load(f'{F}k{f}_{f:04d}.npz'); z=d['z']; Z=d['c'][...,2]/.005-100; wall=(z<400)&(Z>.9)&(Z<13)
u=np.zeros_like(mv); u[:,60:-60]=True; u[50:]&=True; h=(m[...,0]<.95)&wall&~mv&u; h=(cv2.dilate(h.astype(np.uint8),np.ones((11,11)))>0)&wall
rb=cv2.dilate(mv.astype(np.uint8),np.ones((5,5)))>0; full=h|rb|(z>400); kk=low(k,~full,10); r=rough(f); hp=np.clip(r/(low(r,~rb,10)+2),.7,1.3); tx=1+cv2.GaussianBlur(np.random.default_rng(f).normal(0,1,z.shape).astype(np.float32),(0,0),.8)*.12
w=cv2.GaussianBlur((h&~mv).astype(np.float32),(0,0),1.5)[...,None]*(~mv)[...,None]; cv2.imwrite(f'/root/fn/key{f}.png',(k*(1-w)+kk*hp*tx[...,None]*w).clip(0,255).astype(np.uint8))
