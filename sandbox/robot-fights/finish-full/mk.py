"""mk.py in|out K f : prepare the half-done picture for frame f, or merge the repaint into it"""
import sys,cv2,numpy as np
from warp import *
md,K,f=sys.argv[1],int(sys.argv[2]),int(sys.argv[3]); a=cv2.imread(f'/root/fn/key{K}.png').astype(np.float32); o,m=warp(K,f,a); mv=moving(K,f)
if md=='in': r=fill(rough(f),o,m,mv,np.load(f'{F}k{K}_{f:04d}.npz')['z'],f); cv2.imwrite(f'/root/fn/i{f}.png',(o*m+r*(1-m)).clip(0,255).astype(np.uint8)); print(f,'carried %.2f moving %.2f'%(m.mean(),mv.mean()))
else:
    n=cv2.imread(f'/root/fn/n{f}.png').astype(np.float32); q=n.copy()
    for j,(g,_) in enumerate(groups(f,mv)):
        w=(m[...,0]>.9)&g
        if w.sum()>400: v=local(n,o,w,45); q[g]=(np.minimum(v,n*1.1+2) if j<2 and len(groups(f,mv))>2 else v)[g]
    cv2.imwrite(f'/root/fn/key{f}.png',(o*m+q*(1-m)).clip(0,255).astype(np.uint8))
