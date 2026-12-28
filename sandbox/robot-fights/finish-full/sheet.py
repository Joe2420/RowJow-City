import cv2, sys, numpy as np
ims = []
for f in sys.argv[3:]: i = cv2.imread(f'{sys.argv[1]}/{int(f):04d}.jpg'); i = cv2.resize(i,(640,360)); cv2.putText(i,f,(8,22),0,.6,(0,255,255),1); ims.append(i)
ims += [ims[0]*0]*(-len(ims)%3); cv2.imwrite(sys.argv[2], np.vstack([np.hstack(ims[i:i+3]) for i in range(0,len(ims),3)]))
