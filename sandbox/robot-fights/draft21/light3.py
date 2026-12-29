import bpy,numpy as np
from chore import WALL1,WALL2,COLX
from mathutils import Matrix,Vector
COLD=(.55,.76,1.); WARM=(1.,.55,.22); FIRE=(1.,.34,.07)
def lamp(coll,kind,p,t,e,size,col,soft=.4):
    L=bpy.data.lights.new('l',kind); L.energy=e; L.color=col
    if kind=='SPOT': L.spot_size=size; L.shadow_soft_size=soft; L.spot_blend=.6
    elif kind=='AREA': L.size=size
    else: L.shadow_soft_size=size
    o=bpy.data.objects.new('l',L); coll.objects.link(o); o.matrix_world=Matrix.Translation(p)@(Vector(t)-Vector(p)).to_track_quat('-Z','Y').to_matrix().to_4x4(); return o
def light(sc,coll,LAMPS):
    w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; b=w.node_tree.nodes['Background']; b.inputs[0].default_value=(.20,.38,.72,1); b.inputs[1].default_value=.09
    s=lamp(coll,'SUN',(0,0,40),(9,6,0),1.1,1,(.60,.78,1.)); s.data.angle=.02   # moon through the open strips of the roof
    for x in (-26,-10,6,22,38,54): lamp(coll,'AREA',(x+4,0,21.5),(x+4,0,0),1900,5.5,COLD)
    for x,y in ((-10,6.5),(14,-6.5),(38,6.5)): lamp(coll,'AREA',(x,y,21.5),(x,y,0),600,4,COLD)
    for x,y,z,wm,k in LAMPS:
        if k=='bay': lamp(coll,'SPOT',(x,y,z),(x,y,0),9500 if wm else 14000,1.5,WARM if wm else COLD,.25)
        else: lamp(coll,'SPOT',(x,y,z),(x,y*.98,0),1500,2.7,WARM,.12)
    # floodlight over the first wall (the lamp of the opening shot), hard side light for each part of the hall
    lamp(coll,'SPOT',(WALL1+3.4,.2,13.5),(WALL1+.8,.2,0),26000,1.25,COLD,.3); lamp(coll,'SPOT',(-9,14,10.5),(-24,0,1.5),16000,.85,COLD,.25); lamp(coll,'SPOT',(-2,-14.8,9.5),(6,2,1.5),15000,1.0,COLD,.25); lamp(coll,'SPOT',(24,14.5,10),(12,0,1),12000,.9,WARM,.25); lamp(coll,'SPOT',(COLX+15,12,10.5),(COLX,0,2.5),30000,.9,COLD,.25); lamp(coll,'SPOT',(COLX-2,-14,8),(COLX+1,0,3),16000,1.1,WARM,.25)
    for x,y in ((WALL1-10,5.5),(WALL1-11,-10)): lamp(coll,'SPOT',(x,y,7),(x+1,y,0),6500,2.4,WARM,.15)
    lamp(coll,'AREA',(WALL1-18,-24,16),(WALL1-26,-3,3),9000,6,COLD)
    for x in np.arange(-26,72,16): # night light in the side windows
        for sd in (1,-1): lamp(coll,'AREA',(x,sd*31,8.6),(x,0,4),1500,6,COLD)
