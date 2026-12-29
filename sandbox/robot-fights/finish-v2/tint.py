"""tint.py : frames 190-196: one even colour gain on the wall panel so it matches frame 197, when it breaks"""
import cv2,numpy as np
rd=lambda p:cv2.imread(p).astype(np.float32)
r=rd('/root/fn/o2/0197.png'); box=(slice(120,330),slice(205,330)); t=r[box].mean((0,1))
box2=(slice(120,330),slice(650,760)); t2=r[box2].mean((0,1))
for f in range(190,197):
    o=rd(f'/root/fn/o/{f:04d}.png'); a=o[box].mean((0,1)); a2=o[box2].mean((0,1)); print(f,a.round(),t.round(),a2.round(),t2.round())
    s=cv2.GaussianBlur(o,(0,0),5); ratio=s[...,0]/s[...,2].clip(4); ra=a[0]/a[2]; m=np.clip((1.55-ratio/ra)/.3,0,1); q=np.zeros(m.shape,np.float32); q[15:425,190:800]=1; m=cv2.GaussianBlur((m*q).astype(np.float32),(0,0),3)[...,None]
    x=np.clip((np.arange(1024)-330)/320,0,1)[None,:,None]; g=(t/a)*(1-x)+(t2/a2)*x
    cv2.imwrite(f'/root/fn/o2/{f:04d}.png',(o*(1+(g-1)*m)).clip(0,255).astype(np.uint8))
