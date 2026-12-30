import bpy,sys; sys.path[:0]=['/root/f2/t2','/root/f2']
from walk import *; from bake import Body6; import robo,os
os.chdir('/root/f2/t2'); B=Body6('rhino'); pr=None; sl=[]; lo=[]
for f in range(0,240,2):
    P=pose(f); v=robo.at(B,P); c={l:(np.median(v[B.foot[l],:2],0),v[B.foot[l],2].min()) for l in LEGS}
    for l in LEGS:
        if P['feet'][l][1][2]<1e-3:
            lo.append((round(float(c[l][1]),3),f,l))
            if pr is not None and pr[1]['feet'][l][1][2]<1e-3: sl.append((round(float(np.linalg.norm(c[l][0]-pr[0][l][0])),3),f,l))
    pr=(c,P)
print('slide',sorted(sl)[-6:]); lo.sort(); print('sole',lo[:3],lo[-6:]); print('height',v[:,2].max())
