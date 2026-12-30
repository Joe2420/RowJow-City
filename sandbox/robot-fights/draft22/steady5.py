"""the same for the wall break: iron follows the model, resting stones and floor light are averaged in place. steadyB.py SRC OUT N f.."""
import sys,os; A=sys.argv[:]; sys.argv=['x','/tmp/x','640','1']
import numpy as np,cv2,bpy,robo,surfmv,ram; from pos import *
W=int(os.environ.get('W','1280')); H=W*9//16; CAM=((.9,1.0,1.55),-2.9,2.0,0.,float(os.environ.get('FOV','31'))); CAM=(np.array(CAM[0]),)+CAM[1:]; SRC,OUT=A[1:3]; N=int(A[3]); FS=[int(x) for x in A[4:]]
PO=np.load('/root/hd/p6.npz',allow_pickle=True)['pose']; B,o,m=robo.make(bpy.context.scene.collection,1.); D={}; NP=len(PO[0])
def get(f):
    p=f'{SRC}/{f:04d}.npz'
    if f not in D and f>0 and os.path.exists(p):
        q=np.load(p); D[f]=dict(rob=q['rob'].astype(np.float32),z=np.minimum(q['z'],1e3).astype(np.float32),al=q['al'].astype(np.float32),sh=q['sh'].astype(np.float32),i=q['i'],v=surfmv.proj(robo.at(B,ram.pose(f)),CAM,W,H))
    return D.get(f)
def isrob(f): return D[f]['i']==RID
def warp(f,j,src=None):
    a,b=D[f],get(j); mx,my,ez,ok=surfmv.field(a['v'],b['v'],a['z'],W,H); w=lambda x,i:cv2.remap(x,mx,my,i); r=w(b['rob'] if src is None else src,1); return r,ok&(np.abs(w(b['z'],0)-ez)<.12)&(w(b['al'],1)>.95)&isrob(f)&(w(isrob(j).astype(np.float32),1)>.95)
def Rm(q): w,x,y,z=q.T; return np.stack([1-2*(y*y+z*z),2*(x*y-w*z),2*(x*z+w*y),2*(x*y+w*z),1-2*(x*x+z*z),2*(y*z-w*x),2*(x*z-w*y),2*(y*z+w*x),1-2*(x*x+y*y)],-1).reshape(-1,3,3)
FL=W/2/np.tan(np.radians(CAM[4])/2); RC=surfmv.rot(CAM[1],CAM[2],CAM[3]); yy_,xx_=np.mgrid[:H,:W].astype(np.float32); RAY=np.stack([(xx_+.5-W/2)/FL,-(yy_+.5-H/2)/FL,-np.ones((H,W),np.float32)],-1)@RC.T
def stones(f,j):
    """every stone moves as one rigid block: exact place of each of its points in the other frame"""
    i=D[f]['i'].astype(int); m=(i>0)&(i<=NP)&(D[f]['al']>.98); n=len(PO)-1; k=i[m]-1; A,B_=PO[min(f,n)][k],PO[min(j,n)][k]; P=CAM[0]+RAY[m]*D[f]['z'][m][:,None]; l=np.einsum('nji,nj->ni',Rm(A[:,3:]),P-A[:,:3]); Q=np.einsum('nij,nj->ni',Rm(B_[:,3:]),l)+B_[:,:3]; q=(Q-CAM[0])@RC; mx=xx_.copy(); my=yy_.copy(); mx[m]=W/2+FL*q[:,0]/-q[:,2]-.5; my[m]=H/2+FL*q[:,1]/q[:,2]-.5; ez=np.zeros((H,W),np.float32); ez[m]=-q[:,2]
    v=np.hypot(mx-xx_,my-yy_)/max(1,abs(j-f)); w=lambda x,o:cv2.remap(x,mx,my,o); ok=m&(w(D[j]['i'].astype(np.float32),0)==i)&(np.abs(w(D[j]['z'],0)-ez)<.04)&(w(D[j]['al'],1)>.98); e=cv2.GaussianBlur(cv2.erode(ok.astype(np.uint8),np.ones((5,5),np.uint8)).astype(np.float32),(0,0),1.5)*ok; return w(D[j]['rob'],1),e*np.clip(2-v/5,0,1)   # fast ones are blurred by their own movement, leave those
def steady(f):
    a=get(f); L=lambda x:np.log(x+.004); c=L(a['rob']); S=c.copy(); w=np.ones((H,W,1),np.float32); bl=lambda x:cv2.GaussianBlur(x,(0,0),2.5); sh=a['sh']*2; sw=2.
    for j in range(f-N,f+N+1):
        if j==f or not get(j): continue
        q=.6+.4*np.cos(np.pi*(j-f)/(N+1)); r,k=warp(f,j); r=L(r); g=q*(k&(a['al']>.95))*np.clip(2-np.abs(bl(r)-bl(c)).max(2)/.35,0,1); S+=r*g[...,None]; w+=g[...,None]
        r,k=stones(f,j); r=L(r); g=q*k*np.clip(2-np.abs(bl(r)-bl(c)).max(2)/.35,0,1); S+=r*g[...,None]; w+=g[...,None]
        if abs(j-f)<3: sh=sh+D[j]['sh']; sw+=1
    return np.maximum(np.exp(S/w)-.004,0),sh/sw
RID=int(os.environ.get('RID','0'))
if __name__=='__main__':
    os.makedirs(OUT,exist_ok=True)
    for f in FS:
        r,s=steady(f); q=dict(np.load(f'{SRC}/{f:04d}.npz')); q['rob']=r.astype(np.float16); q['sh']=s.astype(np.float16); np.savez(f'{OUT}/{f:04d}.npz',**q); print('S',f,flush=True)
        for j in list(D):
            if j<f-N: del D[j]
