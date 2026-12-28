"""fillin.py f... : each frame from its two neighbouring key pictures, blended on the surface"""
import sys,cv2,numpy as np
from warp import *
KS=[124,131,138,145,152]
key={k:cv2.imread(f'/root/fin/key{k}.png') for k in KS}; key={k:v.astype(np.float32) for k,v in key.items() if v is not None}
for f in map(int,sys.argv[1:]):
    if f in KS: cv2.imwrite(f'/root/fin/o{f}.png',key[f]); continue
    a=max(k for k in KS if k<f); b=a+7; t=(f-a)/7; oa,ma=warp(a,f,key[a]); ob,mb=warp(b,f,key[b]); mv=moving(a,f)|moving(b,f)
    s=t*t*(3-2*t); wa=ma*(1-s); wb=mb*s; n=wa+wb; o=(oa*wa+ob*wb)/np.maximum(n,1e-4); m=np.clip(np.maximum(ma,mb)*1.0,0,1); z=np.load(f'{F}k{a}_{f:04d}.npz')['z']
    r=fill(rough(f),o,m,mv,z); cv2.imwrite(f'/root/fin/o{f}.png',(o*m+r*(1-m)).clip(0,255).astype(np.uint8)); print(f,'covered %.3f'%m.mean(),flush=True)
