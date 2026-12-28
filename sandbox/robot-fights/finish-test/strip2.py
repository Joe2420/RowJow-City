import cv2,numpy as np
from chore import *
from bake import Body
from warp import look,cam
B=Body('rhino'); h=np.where(B.dom==B.n.index('head'))[0]; R=[]; bod=np.where(B.dom==B.n.index('chest'))[0]
def box(f,ix,r):
    v=B.at(f)[ix].mean(0); c=cam(f); M=look(c); q=M[:3,:3].T@(v-c['pos']); F=c['lens']/36*1280; return int(640-F*q[0]/q[2]),int(360+F*q[1]/q[2]),r
m=[]
for f in range(124,153):
    im=cv2.imread(f'/root/fin/f{f}.png'); T=[]
    for ix,r in ((h,120),(bod,120)):
        x,y,r=box(f,ix,r); p=cv2.copyMakeBorder(im,150,150,150,150,cv2.BORDER_REPLICATE)[y+150-r:y+150+r,x+150-r:x+150+r]; T.append(p); m.append(p.mean())
    cv2.putText(T[0],str(f),(5,20),0,.6,(0,255,255),2); R.append(np.vstack(T))
R.append(R[0]*0); print('head',np.round(m[::2],1),'\nbody',np.round(m[1::2],1)); cv2.imwrite('/root/fin/st.jpg',np.vstack([np.hstack(R[k:k+8]) for k in (0,8,16)]))
