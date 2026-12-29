import cv2,numpy as np
from head import *
from tone import tone
c=np.load('/root/fn/hi/0239.npz')['c'][Y0*2:Y0*2+540,X0*2:X0*2+960]; r=(tone(c.astype(np.float32),1.5)*255)[...,::-1].astype(np.float32).clip(0,255).copy(); I=np.load('/root/fn/hip/0239.npy')[Y0*2:Y0*2+540,X0*2:X0*2+960]; g=I==1
cv2.imwrite('/root/fn/h_t.png',cv2.resize(r,(1024,576)).clip(0,255).astype(np.uint8))
o,m=carry(134,239,cv2.imread('/root/fn/key134.png').astype(np.float32)); m=m*g
# take out the wall that leaked onto the horn and the blue sheen on the brow
m=m*~((o[...,0]>o[...,2]*1.25)&(o.mean(2)>95)); m=cv2.erode(m,np.ones((3,3))); m=cv2.GaussianBlur(m,(0,0),2)[...,None]*g[...,None]
o=o.mean(2,keepdims=True)*.35+o*.65
bg=r.mean(2,keepdims=True)*np.array([.62,.5,.42],np.float32); k=np.where(g[...,None],r*.9,bg); k=k*(1-m)+o*m
cv2.imwrite('/root/fn/h_i.png',cv2.resize(k,(1024,576),interpolation=cv2.INTER_CUBIC).clip(0,255).astype(np.uint8)); print(m.sum()/g.sum())
cv2.imwrite('/root/fn/w.jpg',np.hstack([cv2.imread('/root/fn/h_t.png'),cv2.imread('/root/fn/h_i.png')]))
