"""fit.py f pictures... : how well a painted picture keeps the robots' outlines and inner lines of the render (1 = same)"""
import sys,cv2,numpy as np
from warp import *
f=int(sys.argv[1]); R=np.load(f'/root/fn/rob/{f:04d}.npy'); r=rough(f); z=np.load(f'/root/fn/tex/{f:04d}.npz')['z']
def gr(a):
    a=cv2.GaussianBlur(np.log1p(a.astype(np.float32).mean(2)),(0,0),1.6); return cv2.Sobel(a,5,1,0),cv2.Sobel(a,5,0,1)
def ori(a):
    x,y=gr(a); m=np.hypot(x,y); return np.dstack([x*x-y*y,2*x*y])/(m[...,None]**1.4+1e-3)
B=cv2.dilate(R.astype(np.uint8),np.ones((9,9)))>0; A=ori(r); w=np.linalg.norm(A,axis=2); S=[]
for p in sys.argv[2:]:
    C=ori(cv2.imread(p)); n=lambda m:float((A*C).sum(2)[m].sum()/np.sqrt((A**2).sum(2)[m].sum()*(C**2).sum(2)[m].sum())); S.append((round(n(B),3),round(n(~B),3),p.split('/')[-1]))
print(f,*sorted(S,reverse=True),sep='\n')
