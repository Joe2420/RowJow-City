"""flashing of the stones themselves, independent of their movement: brightness of every stone in the finished picture, frame before / this / frame after.
stoneflick.py NPZDIR PNGDIR f0 f1"""
import sys,os,cv2,numpy as np
S,O,a,b=sys.argv[1],sys.argv[2],int(sys.argv[3]),int(sys.argv[4]); T={}; C={}
for f in range(a,b+1):
    if not os.path.exists(f'{O}/{f:04d}.png') or not os.path.exists(f'{S}/{f:04d}.npz'): continue
    q=np.load(f'{S}/{f:04d}.npz'); i=np.where(q['al']>.98,q['i'],0).astype(int); g=cv2.cvtColor(cv2.imread(f'{O}/{f:04d}.png'),cv2.COLOR_BGR2GRAY).astype(np.float32)
    if g.shape!=i.shape: g=cv2.resize(g,i.shape[::-1],interpolation=cv2.INTER_AREA)
    n=np.bincount(i.ravel(),minlength=900); T[f]=(np.bincount(i.ravel(),g.ravel(),minlength=900)/np.maximum(n,1),n)
R=[]
for f in T:
    if f-1 in T and f+1 in T:
        (p,np_),(c,nc),(x,nx)=T[f-1],T[f],T[f+1]; lo=np.minimum(np.minimum(np_,nc),nx); hi=np.maximum(np.maximum(np_,nc),nx); ok=(lo>250)&(lo/np.maximum(hi,1)>.75); ok[0]=False
        s=np.maximum(np.minimum(c-p,c-x),np.minimum(p-c,x-c)).clip(0)
        for k in np.nonzero(ok)[0]: R.append((s[k],f,k,nc[k]))
v=np.array([r[0] for r in R]); print('stone checks',len(v),'mean %.2f  95%% %.2f  worst %.1f (0-255)  over 8: %d'%(v.mean(),np.percentile(v,95),v.max(),(v>8).sum())); print([(round(float(r[0]),1),r[1],int(r[2]),int(r[3])) for r in sorted(R,reverse=True)[:8]])
