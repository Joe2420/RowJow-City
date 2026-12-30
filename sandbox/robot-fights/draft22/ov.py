import sys; sys.path.insert(0,'/root/hd')
import pv,cv2,numpy as np
E=pv.load('old_bus_depot'); d=np.load('/root/hd/pano.npz'); P,N,i=d['P'],d['N'].astype(np.float32),d['i']; r=np.linalg.norm(P-[0,0,1.6],axis=-1)
e=(np.abs(np.diff(np.log(r+1e-3),axis=1,prepend=0))>.03)|(np.abs(np.diff(np.log(r+1e-3),axis=0,prepend=0))>.03)|(np.linalg.norm(np.diff(N,axis=1,prepend=0),axis=-1)>.3)|(np.linalg.norm(np.diff(N,axis=0,prepend=0),axis=-1)>.3)
im=pv.tm(cv2.resize(E,(4096,2048),interpolation=3),1.8); im[e]=(0,0,255); im=im[700:1250]
cv2.imwrite('/root/hd/ov.jpg',np.vstack([im[:,:2048],im[:,2048:]]))
