"""measures the flicker on the iron between every pair of neighbours. flick.py ZSRC PICSRC f.."""
import sys; A=sys.argv[:]; sys.argv=['x','/tmp/none','1','0']; import steadyB as s,numpy as np,cv2,os
s.SRC=A[1]; T=[]
for f in map(int,A[3:]):
    if not(s.get(f) and s.get(f-1)): continue
    P={j:np.load(f'{A[2]}/{j:04d}.npz')['rob'].astype(np.float32) for j in(f,f-1)}; r,k=s.warp(f,f-1,P[f-1]); k&=s.D[f]['al']>.99; k=cv2.erode(k.astype(np.uint8),np.ones((3,3)))>0; d=(np.log(r+.004)-np.log(P[f]+.004)).mean(2)*k; g=np.abs(cv2.GaussianBlur(d,(0,0),3)/np.maximum(cv2.GaussianBlur(k.astype(np.float32),(0,0),3),.05))[k]; T.append((f,g.mean(),np.percentile(g,95),d[k].mean())); print('%d patches mean %.3f p95 %.3f all-over %.4f'%T[-1],flush=True); s.D.pop(f-1)
T=np.array(T); print('ALL mean %.3f p95 mean %.3f worst p95 %.3f (frame %d)'%(T[:,1].mean(),T[:,2].mean(),T[:,2].max(),T[T[:,2].argmax(),0]))
