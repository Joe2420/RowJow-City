"""fillin.py f... : each frame from its neighbouring key pictures, blended on the surface"""
import sys,os,cv2,numpy as np
from warp import *
from plan import near
C={}
def key(k):
    if k not in C: C[k]=cv2.imread(f'/root/fn/key{k}.png').astype(np.float32)
    return C[k]
for f in map(int,sys.argv[1:]):
    out=f'/root/fn/o/{f:04d}.png'
    if os.path.exists(out): continue
    n=near(f)
    if f in n: cv2.imwrite(out,key(f).clip(0,255).astype(np.uint8)); continue
    W=[]; mv=False
    for k in n:
        o,m=warp(k,f,key(k)); mv=mv|moving(k,f); s=1. if len(n)==1 else 1-abs(f-k)/(n[1]-n[0]); W.append((o,m,s*s*(3-2*s)+1e-3))
    t=sum(m*s for o,m,s in W); o=sum(o*m*s for o,m,s in W)/np.maximum(t,1e-5); m=np.clip(np.max([m for _,m,_ in W],0),0,1); z=np.load(f'{F}k{n[0]}_{f:04d}.npz')['z']
    r=fill(rough(f),o.astype(np.float32),m.astype(np.float32),mv,z,f); cv2.imwrite(out,(o*m+r*(1-m)).clip(0,255).astype(np.uint8)); print(f,'covered %.3f'%m.mean(),flush=True)
