"""where every visible point of the robot sits in the neighbouring frames, from the model itself (no guessing from pictures)"""
import numpy as np,cv2,math
def rot(yaw,pit,rol):
    a,b,c=math.radians(90+pit),math.radians(rol),-math.radians(yaw); X=np.array([[1,0,0],[0,math.cos(a),-math.sin(a)],[0,math.sin(a),math.cos(a)]]); Y=np.array([[math.cos(b),0,math.sin(b)],[0,1,0],[-math.sin(b),0,math.cos(b)]]); Z=np.array([[math.cos(c),-math.sin(c),0],[math.sin(c),math.cos(c),0],[0,0,1]]); return Z@Y@X
def proj(v,cam,W,H):
    p,y,pi,r,fov=cam; q=(v-p)@rot(y,pi,r); F=W/2/math.tan(math.radians(fov)/2); return W/2+F*q[:,0]/-q[:,2],H/2+F*q[:,1]/q[:,2],-q[:,2]
def field(a,b,z,W,H):
    """a,b = (x,y,depth) of all vertices now and in the other frame; z = depth picture now. gives map x,y in the other frame, expected depth there"""
    x,y,d=a; i,j=np.round(y).astype(int),np.round(x).astype(int); ok=(i>=0)&(i<H)&(j>=0)&(j<W); ii,jj=i.clip(0,H-1),j.clip(0,W-1); zn=cv2.dilate(np.minimum(z,1e3).astype(np.float32),np.ones((3,3))); ok&=d<zn[ii,jj]+.06; ii,jj=ii[ok],jj[ok]; A=np.zeros((H,W,4),np.float32); np.add.at(A,(ii,jj),np.c_[(b[0]-x)[ok],(b[1]-y)[ok],(b[2]-d)[ok],np.ones(ok.sum())].astype(np.float32))
    o=np.zeros((H,W,3),np.float32); done=np.zeros((H,W),bool)
    for s in(1.0,2.,4.,9.):
        G=cv2.GaussianBlur(A,(0,0),s); m=(G[...,3]>.03)&~done; o[m]=G[m][:,:3]/G[m][:,3:]; done|=m
    yy,xx=np.mgrid[:H,:W].astype(np.float32); return xx+o[...,0],yy+o[...,1],z+o[...,2],done
