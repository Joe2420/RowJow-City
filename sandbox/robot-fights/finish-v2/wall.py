import cv2,numpy as np
k=cv2.imread('/root/fn/key_v1/key190.png').astype(np.float32); H,W=576,1024
# panel: 337..515 between the old painted wall on the left and the columns; target tone = old wall left of it, row by row
G=lambda a,s:cv2.GaussianBlur(a,(0,0),s)
x0,x1=337,512; y0,y1=62,392
L=G(k[:,255:332].mean(1,keepdims=True).repeat(9,1),12)[:,4:5]           # rows x 1 x 3
old=k[:,300:330].copy(); L=np.median(k[:,268:332],axis=1)[:,None]; L=cv2.GaussianBlur(L.astype(np.float32),(1,61),18)
if L.ndim==2: L=L[:,None]
p=k[:,x0:x1]; lo=cv2.GaussianBlur(cv2.copyMakeBorder(p,0,0,60,60,cv2.BORDER_REFLECT),(0,0),28)[:,60:-60]
q=p/np.maximum(lo,4)*(L*.96); a=np.zeros((H,W,1),np.float32); a[y0:y1,x0-14:x1]=1; a=cv2.GaussianBlur(a[...,0],(0,0),5)[...,None]
o=k.copy(); f=k.copy(); f[:,x0:x1]=q; f[:,x0-20:x0]=k[:,x0-20:x0]
m=np.zeros((H,W),np.float32); m[y0:y1,x0:x1-6]=1; ramp=np.clip((np.arange(W)-x0)/16,0,1)*np.clip((x1-3-np.arange(W))/4,0,1); m=m*ramp; m=cv2.GaussianBlur(m,(1,15),4)[...,None]
# do not touch the bright steel column
o=k*(1-m)+f*m; cv2.imwrite('/root/fn/key190.png',o.clip(0,255).astype(np.uint8)); cv2.imwrite('/root/fn/w.jpg',np.hstack([k,o]))
