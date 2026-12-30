"""averages every spot of the robot over the neighbouring frames (exact movement from the model). steady.py SRC OUT N f.."""
import sys,os; A=sys.argv[:]; sys.argv=['x','/tmp/x','640','1']
import numpy as np,cv2,bpy,robo,surfmv,shotC; from walk import *
W,H=1280,720; SRC,OUT=A[1:3]; N=int(A[3]); FS=[int(x) for x in A[4:]]; os.makedirs(OUT,exist_ok=True)
B,o,m=robo.make(bpy.context.scene.collection,1.); D={}
def get(f):
    p=f'{SRC}/{f:04d}.npz'
    if f not in D and os.path.exists(p):
        q=np.load(p); D[f]=dict(rob=q['rob'].astype(np.float32),z=np.minimum(q['z'],1e3).astype(np.float32),al=q['al'].astype(np.float32),sh=q['sh'].astype(np.float32),v=surfmv.proj(robo.at(B,pose(f)),shotC.camC(f),W,H))
    return D.get(f)
def warp(f,j,src=None):
    a,b=D[f],get(j); mx,my,ez,ok=surfmv.field(a['v'],b['v'],a['z'],W,H); w=lambda x,i:cv2.remap(x,mx,my,i); r=w(b['rob'] if src is None else src,1); return r,ok&(np.abs(w(b['z'],0)-ez)<.12)&(w(b['al'],1)>.95)
def steady(f):
    a=get(f); L=lambda x:np.log(x+.004); c=L(a['rob']); S=c.copy(); w=np.ones((H,W,1),np.float32); blur=lambda x:cv2.GaussianBlur(x,(0,0),2.5)
    for j in range(f-N,f+N+1):
        if j!=f and get(j):
            r,k=warp(f,j); r=L(r); e=np.abs(blur(r)-blur(c)).max(2); g=(.6+.4*np.cos(np.pi*(j-f)/(N+1)))*(k&(a['al']>.95))*np.clip(2-e/.35,0,1); S+=r*g[...,None]; w+=g[...,None]
    return np.maximum(np.exp(S/w)-.004,0)
if __name__=='__main__':
    for f in FS:
        r=steady(f); s=[get(j)['sh'] for j in range(f-N,f+N+1) if get(j)]; np.savez(f'{OUT}/{f:04d}.npz',rob=r.astype(np.float16),al=D[f]['al'].astype(np.float16),z=D[f]['z'],sh=D[f]['sh'].astype(np.float16)); print('S',f,len(s),flush=True)
        for j in list(D):
            if j<f-N: del D[j]
