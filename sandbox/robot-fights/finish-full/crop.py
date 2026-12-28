import cv2,numpy as np
from tone import tone
B={168:(256,150,484),106:(182,236,212)}
import os
for f,(x,y,w) in B.items():
    if not os.path.exists(f'/root/fn/hi/{f:04d}.npz'): continue
    h=w*9//16; c=np.load(f'/root/fn/hi/{f:04d}.npz')['c']; r=(tone(c,1.6)*255)[...,::-1].clip(0,255).astype(np.uint8); s=2; q=r[y*s:(y+h)*s,x*s:(x+w)*s]; cv2.imwrite(f'/root/fn/t{f}c.png',cv2.resize(q,(1024,576),interpolation=cv2.INTER_CUBIC))
    i=cv2.imread(f'/root/fn/i{f}.png'); cv2.imwrite(f'/root/fn/i{f}c.png',cv2.resize(i[y:y+h,x:x+w],(1024,576),interpolation=cv2.INTER_CUBIC))

r=lambda n:cv2.imread(f'/root/fn/{n}.png'); cv2.imwrite('/root/fn/v.jpg',np.vstack([np.hstack([r(a),r(b)]) for a,b in (('t168c','i168c'),('key211','i204'),('key225','key141'))]))
