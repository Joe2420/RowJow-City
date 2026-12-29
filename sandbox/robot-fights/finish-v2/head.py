import cv2,numpy as np
from warp import *
from chore import cam
X0,Y0,CW=250,146,480   # crop of the 1024 frame
def carry(K,f,img):
    d=np.load(f'/root/fn/hip/k{K}_{f:04d}.npz'); q=d['c']; y,x,h,w=Y0*2,X0*2,CW*9//8,CW*2; q=q[y:y+h,x:x+w]; ok=q.min(2)>.05; P=q/.005-100
    c=np.load(f'/root/fn/hip/cam{K}.npz'); M=c['M']; X=(P-M[:3,3])@M[:3,:3]; z=np.maximum(-X[...,2],1e-3); fl=float(c['lens'])/36*1024; u=(512+fl*X[...,0]/z-.5).astype(np.float32); v=(288-fl*X[...,1]/z-.5).astype(np.float32)
    zk=np.load(f'/root/fn/pos/k{K}_{K:04d}.npz')['z']; lo=cv2.remap(cv2.erode(zk,np.ones((3,3))),u,v,0,borderValue=-1); hi=cv2.remap(cv2.dilate(zk,np.ones((3,3))),u,v,0,borderValue=-1); ok&=(z<hi*1.01+.05)&(z>lo*.99-.05)&(u>2)&(v>2)&(u<1021)&(v<573)
    j=np.minimum(np.hypot(cv2.Sobel(u,5,1,0)/8,cv2.Sobel(v,5,1,0)/8),np.hypot(cv2.Sobel(u,5,0,1)/8,cv2.Sobel(v,5,0,1)/8)); ok&=cv2.medianBlur(j.astype(np.float32),5)>.2
    m=cv2.erode(cv2.medianBlur(ok.astype(np.uint8),5),np.ones((3,3))).astype(np.float32); return cv2.remap(img,u,v,cv2.INTER_LANCZOS4),cv2.GaussianBlur(m,(0,0),1.5)*(m>0)
if __name__=='__main__':
    I=np.load('/root/fn/hip/0239.npy')[Y0*2:Y0*2+CW*9//8,X0*2:X0*2+CW*2]; R=[]
    for K in (134,141,218):
        o,m=carry(K,239,cv2.imread(f'/root/fn/key{K}.png').astype(np.float32)); m=m*(I==1); print(K,m.sum()/(I==1).sum()); R.append(o*m[...,None]+90*(1-m[...,None]))
    cv2.imwrite('/root/fn/w.jpg',np.vstack([np.hstack(R[:2]),np.hstack([R[2],(I==1)[...,None].repeat(3,2)*255.])]).clip(0,255).astype(np.uint8))
