"""test A: two moving shots of the same real hall. blender part writes positions, numpy part the photo colours"""
import bpy,sys,os,math,numpy as np,cv2
from mathutils import Matrix,Vector,Euler
def ss(t): return t*t*(3-2*t)
def cam(shot,f):
    n=120; t=ss(np.clip(f/(n-1),0,1)); s=f/24
    j=lambda a,k: a*(math.sin(s*1.1+k)+.5*math.sin(s*2.3+2*k)+.25*math.sin(s*4.1+3*k))
    if shot==1: p=np.array([1.5-3.0*t,1.7-2.0*t,1.42+.12*t]); yaw=172+6*t; pit=2.2+.6*t; fov=58
    else: p=np.array([-2.2+3.6*t,-2.4+1.2*t,1.35+.15*t]); yaw=22+24*t; pit=4.5-.8*t; fov=60
    p=p+[j(.012,1),j(.01,2),j(.012,3)]; return p,yaw+j(.10,4),pit+j(.08,5),j(.10,6),fov
def put(co,shot,f):
    p,y,pi,ro,fov=cam(shot,f); co.location=p; co.rotation_mode='XYZ'; co.rotation_euler=(math.radians(90+pi),math.radians(ro),-math.radians(y)); co.data.type='PERSP'; co.data.angle=math.radians(fov)
if __name__=='__main__':
    import bpy; from pos import *; import warp
    shot=int(sys.argv[1]); out=sys.argv[2]; os.makedirs(out,exist_ok=True); sc,co=setup(2560,1440); sc.render.threads_mode='FIXED'; sc.render.threads=2
    for f in map(int,sys.argv[3:]):
        put(co,shot,f); fp=f'/tmp/a{shot}_{f}.exr'; sc.render.filepath=fp; bpy.ops.render.render(write_still=True); d=rd(fp); os.remove(fp)
        P=np.stack([d['Position.'+c] for c in 'XYZ'],-1); c=warp.color(P,d['Object Index.X']); c=cv2.resize(np.minimum(c,40),(1280,720),interpolation=cv2.INTER_AREA); np.save(f'{out}/{shot}_{f:04d}.npy',c.astype(np.float16)); cv2.imwrite(f'{out}/{shot}_{f:04d}.png',warp.film(c,(2.3,1.25)[shot-1],f,bloom=.06))
