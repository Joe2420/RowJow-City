"""surface colour of the painted wall: photo / measured light. alb5.py CAL.npz"""
import os; os.environ['OPENCV_IO_ENABLE_OPENEXR']='1'
import sys,numpy as np,cv2,math; from ram import WY; import warp; import re
src=open('shot5.py').read(); CAM=eval(re.search(r"CAM=(dict\(.*\))",src).group(1).replace("os.environ","os.environ")); D=np.load(sys.argv[1]); R=D['rob'].astype(np.float32); H,W=R.shape[:2]; X0,X1,Z0,Z1=-3.1,2.75,.3,4.05; S=400
x,z=np.meshgrid(np.linspace(X0,X1,int((X1-X0)*S)),np.linspace(Z1,Z0,int((Z1-Z0)*S))); P=np.stack([x,np.full_like(x,WY),z],-1).astype(np.float32)
from surfmv import rot
q=(P-np.array(CAM['p']))@rot(CAM['yaw'],CAM['pit'],0.); F=W/2/math.tan(math.radians(CAM['fov'])/2); u=(W/2+F*q[...,0]/-q[...,2]-.5).astype(np.float32); v=(H/2+F*q[...,1]/q[...,2]-.5).astype(np.float32); E=cv2.remap(cv2.GaussianBlur(R,(0,0),4),u,v,1,borderMode=cv2.BORDER_REPLICATE)/.5
ph=warp.color(P,None)[...,::-1]; a=ph/np.maximum(E,1e-3); print('photo',np.median(ph,(0,1)),'light',np.median(E,(0,1)),'albedo',np.percentile(a.mean(2),(1,10,50,90,99)).round(3)); cv2.imwrite('/root/hd/alb5.hdr',np.clip(a,.01,.95)[...,::-1].astype(np.float32))

cl=float(os.environ.get('ALB','.11')); m=np.minimum(a,np.array([cl*1.04,cl,cl*.93],np.float32)); ad=np.maximum(ph-m*E,0); print('kept',np.median(ad/ph)); cv2.imwrite('/root/hd/add5.hdr',ad[...,::-1].astype(np.float32))
