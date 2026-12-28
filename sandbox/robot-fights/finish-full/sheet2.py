import cv2,numpy as np,sys
F=list(map(int,sys.argv[2:])); D=sys.argv[1]; T=[]
for f in F:
    i=cv2.resize(cv2.imread(f'{D}/{f:04d}.png'),(640,360),interpolation=cv2.INTER_AREA); cv2.putText(i,str(f),(8,24),0,.7,(0,255,255),2); T.append(i)
while len(T)%3: T.append(T[-1]*0)
cv2.imwrite('/root/fn/s%d.jpg'%F[0],np.vstack([np.hstack(T[k:k+3]) for k in range(0,len(T),3)]),[1,88])
