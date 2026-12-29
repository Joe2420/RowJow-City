import cv2,numpy as np,sys
a=sys.argv; T=[cv2.imread(f'{a[1]}/{int(f):04d}.png') for f in a[3:]]; n=int(a[2]); T+=[T[0]*0]*(-len(T)%n); cv2.imwrite('/root/fn/w.jpg',np.vstack([np.hstack(T[i:i+n]) for i in range(0,len(T),n)]))
