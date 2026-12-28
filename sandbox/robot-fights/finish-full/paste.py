# paste a repainted crop back inside the robot masks only
import cv2,numpy as np,sys
B={168:(256,150,484),106:(182,236,212)}
def paste(f,src,base,ids=(1,),hz=0):
    x,y,w=B[f]; h=w*9//16; I=np.load(f'/root/fn/id/{f:04d}.npy'); m=np.isin(I,ids)
    c=cv2.resize(cv2.imread(src),(w,h),interpolation=cv2.INTER_AREA).astype(np.float32); C=base.copy(); C[y:y+h,x:x+w]=c
    e=np.zeros(m.shape,np.float32); e[y+1:y+h-1,x+1:x+w-1]=1
    a=(cv2.GaussianBlur(m.astype(np.float32),(0,0),.8)*e)[...,None]; return base*(1-a)+(C*(1-hz)+np.array([92,70,48],np.float32)*hz)*a
if __name__=='__main__':
    b=cv2.imread('/root/fn/i168.png').astype(np.float32); o=paste(168,'/root/fn/out/r5/168c_t4.png',b); cv2.imwrite('/root/fn/key168.png',o.clip(0,255).astype(np.uint8))
