"""mk.py in|out K f : prepare the half-done picture for frame f, or merge the repaint into it"""
import sys,cv2,numpy as np
from warp import *
md,K,f=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); a=cv2.imread(f'/root/fin/key{K}.png').astype(np.float32); o,m=warp(K,f,a); mv=moving(K,f)
if md=='in': r=fill(rough(f),o,m,mv,np.load(f'{F}k{K}_{f:04d}.npz')['z']); cv2.imwrite(f'/root/fin/i{f}.png',(o*m+r*(1-m)).clip(0,255).astype(np.uint8)); print(f,'carried %.2f moving %.2f'%(m.mean(),mv.mean()))
else:
    n=cv2.imread(f'/root/fin/n{f}.png').astype(np.float32); q=n.copy()
    for g in (mv,~mv): q[g]=local(n,o,(m[...,0]>.9)&g,45)[g]
    cv2.imwrite(f'/root/fin/key{f}.png',(o*m+q*(1-m)).clip(0,255).astype(np.uint8))
