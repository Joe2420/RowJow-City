# keep the water trembling in frames 44-49
src=open('pud.py').read().split('import os\nos.makedirs')[0].replace("warp.F='/root/pud/pos/'","warp.F='/root/fn/pos/'").replace('if s[0]<44','if s[0]<50'); exec(src)
import os
for f in range(44,50):
    p=f'/root/fn/o/{f:04d}.png'; b=p.replace('.png','_b.png')
    if not os.path.exists(b): os.replace(p,b)
    k=cv2.imread(b).astype(np.float32); s=slope(f).astype(np.float32)*ms; S,m=warp.warp(22,f,s[...,None].repeat(3,2)); s=S[...,0]*m[...,0]; k=cv2.remap(k,gx+3*s,gy+17*s,1,borderMode=1)*(1+np.clip(s,-.6,.9)[...,None]*.55); cv2.imwrite(p,k.clip(0,255).astype(np.uint8)); print(f,abs(s).max())
