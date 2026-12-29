"""kick.py : stones that the rhino would push along in front of it are kicked aside by its feet instead (own small rigid-body run, same floor and weights). Changes pA.npz"""
import re,sys,os
src=open('/root/f2/t3/phys4.py').read(); a=src.index("CUTOFF="); sys.argv=['x','A']; exec(src[:a])
from mathutils import Quaternion
Z=dict(np.load('/root/f2/t3/pA.npz',allow_pickle=True)); P=Z['pose'].copy(); pie=Z['pie']; F0A=40
K={181:(138,(10.,5.5,3.0)),95:(138,(12.,7.5,4.2)),157:(140,(9.,-5.,3.4)),218:(138,(7.,8.5,3.6)),188:(160,(9.,4.5,2.6)),77:(128,(6.,6.,2.)),68:(128,(8.,6.5,3.)),69:(127,(7.,-5.,2.4))}
O={}
for i,(t,v) in K.items():
    q=pie[i]; n=len(q['poly']); c=q['poly'].mean(0); xm=(q['a']+q['b'])/2; w=[(q['a']-xm,*(p-c)) for p in q['poly']]+[(q['b']-xm,*(p-c)) for p in q['poly']]; o=body('k',w,[tuple(range(n))[::-1],tuple(range(n,2*n))]+[(j,(j+1)%n,n+(j+1)%n,n+j) for j in range(n)],P[t-F0A,i,:3],mass=q['m'],trig=t+2,fr=.8,rest=.12); o.rigid_body.kinematic=True
    p0=P[t-F0A,i]; r0=Quaternion(p0[3:]); ax=Vector((-v[1],v[0],0)).normalized()
    for g in range(0,4): s=g/24; o.location=Vector(p0[:3])+Vector(v)*s+Vector((0,0,.02)); o.rotation_quaternion=Quaternion(ax,s*5.5)@r0; fr=t-OFF+g; o.keyframe_insert('location',frame=fr); o.keyframe_insert('rotation_quaternion',frame=fr)
    for fc in ([] if not o.animation_data else [c for c in o.animation_data.action.layers[0].strips[0].channelbags[0].fcurves]):
        for k in fc.keyframe_points: k.interpolation='LINEAR' if 'kinematic' not in fc.data_path else 'CONSTANT'
    O[i]=(o,t)
for f in range(F0,F1+1):
    sc.frame_set(f); dg=bpy.context.evaluated_depsgraph_get(); k=f+OFF-F0A
    for i,(o,t) in O.items():
        if f+OFF>t and 0<=k<len(P): l,r,_=o.evaluated_get(dg).matrix_world.decompose(); P[k,i]=(*l,*r)
for i,(o,t) in O.items(): d=np.linalg.norm(np.diff(P[:,i,:3],axis=0),axis=1)*24; print(i,'kick',t,[P[min(t+a,240)-F0A,i,:3].round(1).tolist() for a in (0,3,8,16,30,60)],'max speed',d[t-F0A:].max().round(1),'end',d[-1].round(2))
Z['pose']=P; np.savez('/root/f2/t3/pA_k.npz',**Z)
