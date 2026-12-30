"""cracks that stay in the standing wall, and powder that settles on the floor. both come from the simulation"""
import numpy as np,cv2,os
from ram import WY
Z_=np.load(os.environ.get('PB','/root/hd/p6.npz'),allow_pickle=True); PO=Z_['pose']; RI=Z_['RI']; PIE=Z_['pie']; X0,X1,Z0,Z1=-3.1,2.75,.3,4.05; S=300; g=np.random.default_rng(3)
off=np.linalg.norm(PO[:,:,:3]-PO[0,:,:3],axis=2); gone=off[-1]>.05; TR=np.where(off.max(0)>.05,(off>.05).argmax(0),999)
def powder(P,f):
    """share of the floor covered by fine grey powder"""
    f=min(f,len(PO)-1); low=(PO[f,:,2]<.75)&(off[f]>.3); h=np.zeros((400,600),np.float32); v=PO[f,low]; ms=np.array([PIE[i]['m'] for i in np.flatnonzero(low)])
    for q,mm in zip(v,ms):
        i,j=int((q[1]-8)*30),int((q[0]+10)*30)
        if 0<=i<400 and 0<=j<600: h[i,j]+=mm**.6
    h=cv2.GaussianBlur(h,(0,0),8)*200+cv2.GaussianBlur(h,(0,0),22)*600; n=cv2.resize(np.random.default_rng(9).normal(0,1,(100,150)).astype(np.float32),(600,400),interpolation=cv2.INTER_CUBIC); h=1-np.exp(-h*.02*np.clip(1+.45*n,.2,2)); return cv2.remap(h,((P[...,0]+10)*30).astype(np.float32),((P[...,1]-8)*30).astype(np.float32),1,borderMode=cv2.BORDER_CONSTANT)

