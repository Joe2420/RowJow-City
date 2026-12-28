import cv2,numpy as np
from tone import tone
R=[]
for f in (136,140,143,145,147,150):
    c=tone(np.load(f'/root/fin/tex/{f:04d}.npz')['c'],6)*255; o=cv2.imread(f'/root/fin/o{f}.png'); R.append(np.vstack([c[...,::-1].astype(np.uint8)[190:576,220:800],o[190:576,220:800]]))
cv2.imwrite('/root/fin/leg.jpg',np.vstack([np.hstack(R[:3]),np.hstack(R[3:])]))
