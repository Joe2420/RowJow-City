import sys,os; sys.path[:0]=[os.path.expanduser('~/f2/t3'),os.path.expanduser('~/f2/t2')]
import bpy,numpy as np
from env import *
from warp import look
sc=bpy.context.scene; [bpy.data.objects.remove(o) for o in list(bpy.data.objects)]
D=build(sc.collection); bpy.context.view_layer.update(); dg=bpy.context.evaluated_depsgraph_get()
f=200; c=cam(f); M=Matrix(look(c).tolist()); o=M.translation
for px,py in ((710,115),(612,18),(138,12),(660,160)):
    d=M.to_3x3()@Vector(((px-400)/800*36/c['lens'],-(py-225)/800*36/c['lens'],-1)); d.normalize(); p=o.copy()
    for k in range(4):
        h,l,n,i,ob,_=sc.ray_cast(dg,p,d)
        if not h: print(px,py,'miss'); break
        m=ob.data.materials[ob.data.polygons[i].material_index].name if len(ob.data.materials) else None; print(px,py,ob.name,m,[round(q,2) for q in l],[round(q,2) for q in n]); p=l+d*.01
