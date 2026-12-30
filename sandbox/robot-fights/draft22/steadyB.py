"""the same for the wall break: iron follows the model, resting stones and floor light are averaged in place. steadyB.py SRC OUT N f.."""
import sys,os; A=sys.argv[:]; sys.argv=['x','/tmp/x','640','1']
import numpy as np,cv2,bpy,robo,surfmv,ram; from pos import *
W,H=1280,720; CAM=((.9,1.0,1.55),-2.5,1.9,0.,36.); CAM=(np.array(CAM[0]),)+CAM[1:]; SRC,OUT=A[1:3]; N=int(A[3]); FS=[int(x) for x in A[4:]]
PO=np.load('/root/hd/pB2.npz',allow_pickle=True)['pose']; B,o,m=robo.make(bpy.context.scene.collection,1.); D={}; NP=len(PO[0])
def get(f):
    p=f'{SRC}/{f:04d}.npz'
    if f not in D and f>0 and os.path.exists(p):
        q=np.load(p); D[f]=dict(rob=q['rob'].astype(np.float32),z=np.minimum(q['z'],1e3).astype(np.float32),al=q['al'].astype(np.float32),sh=q['sh'].astype(np.float32),i=q['i'],v=surfmv.proj(robo.at(B,ram.pose(f)),CAM,W,H))
    return D.get(f)
def isrob(f): return D[f]['i']==RID
def warp(f,j,src=None):
    a,b=D[f],get(j); mx,my,ez,ok=surfmv.field(a['v'],b['v'],a['z'],W,H); w=lambda x,i:cv2.remap(x,mx,my,i); r=w(b['rob'] if src is None else src,1); return r,ok&(np.abs(w(b['z'],0)-ez)<.12)&(w(b['al'],1)>.95)&isrob(f)&(w(isrob(j).astype(np.float32),1)>.95)
def still(f,j):
    n=len(PO)-1; lo,hi=min(f,j),max(f,j); mv=np.abs(PO[min(lo,n):min(hi+1,n)+1]-PO[min(f,n)]).max((0,2)); s=np.zeros(4000,bool); s[1:NP+1]=mv<.002; return s[np.minimum(D[f]['i'],3999)]&(D[f]['i']==D[j]['i'])
def steady(f):
    a=get(f); L=lambda x:np.log(x+.004); c=L(a['rob']); S=c.copy(); w=np.ones((H,W,1),np.float32); bl=lambda x:cv2.GaussianBlur(x,(0,0),2.5); sh=a['sh']*2; sw=2.
    for j in range(f-N,f+N+1):
        if j==f or not get(j): continue
        q=.6+.4*np.cos(np.pi*(j-f)/(N+1)); r,k=warp(f,j); r=L(r); g=q*(k&(a['al']>.95))*np.clip(2-np.abs(bl(r)-bl(c)).max(2)/.35,0,1); S+=r*g[...,None]; w+=g[...,None]
        r=L(D[j]['rob']); g=q*still(f,j)*np.clip(2-np.abs(bl(r)-bl(c)).max(2)/.35,0,1); S+=r*g[...,None]; w+=g[...,None]
        if abs(j-f)<3: sh=sh+D[j]['sh']; sw+=1
    return np.maximum(np.exp(S/w)-.004,0),sh/sw
RID=int(os.environ.get('RID','0'))
if __name__=='__main__':
    os.makedirs(OUT,exist_ok=True)
    for f in FS:
        r,s=steady(f); q=dict(np.load(f'{SRC}/{f:04d}.npz')); q['rob']=r.astype(np.float16); q['sh']=s.astype(np.float16); np.savez(f'{OUT}/{f:04d}.npz',**q); print('S',f,flush=True)
        for j in list(D):
            if j<f-N: del D[j]
