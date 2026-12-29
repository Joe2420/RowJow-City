import cv2,numpy as np,sys
D,n,s=sys.argv[1],int(sys.argv[2]),float(sys.argv[3]); T=[]
for f in sys.argv[4:]: i=cv2.resize(cv2.imread(f'{D}/{int(f):04d}.png'),None,fx=s,fy=s,interpolation=cv2.INTER_AREA); cv2.putText(i,f,(6,20),0,.6,(0,255,255),1); T.append(i)
T+=[T[0]*0]*(-len(T)%n); cv2.imwrite('/root/fn/w.jpg',np.vstack([np.hstack(T[i:i+n]) for i in range(0,len(T),n)]))
