"""Real hall (Poly Haven 'old_bus_depot', CC0) measured from its 360 photo. Origin = camera point on the floor, H = camera height. x east, y north."""
import bpy,numpy as np
H=1.6
def box(name,x0,x1,y0,y1,z0,z1,coll,rot=None):
    v=[(x,y,z) for x in(x0,x1) for y in(y0,y1) for z in(z0,z1)]; f=[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)]
    return mesh(name,v,f,coll)
def mesh(name,v,f,coll):
    me=bpy.data.meshes.new(name); me.from_pydata([tuple(map(float,p)) for p in v],[],f); me.update(); o=bpy.data.objects.new(name,me); coll.objects.link(o); return o
def quad(name,p,coll): return mesh(name,p,[(0,1,2,3)],coll)
XN=[-9.2,-6.1,-3.2,-.2,2.85,5.85,8.85,11.95,15.]; ZN=[5.75,6.6,7.5,8.1,8.3,8.15,7.6,6.7,5.75]
def truss(y,dx,coll,t=.13):
    n=f'truss_{y:.0f}_{dx}'
    box(n+'b',-9.2+dx,15+dx,y-t,y+t,4.86,5.2,coll)
    for i in range(8):
        a,b=XN[i]+dx,XN[i+1]+dx; za,zb=ZN[i],ZN[i+1]
        v=[(x,yy,z) for x,zt in((a,za),(b,zb)) for yy in(y-t,y+t) for z in(zt-.42,zt)]; mesh(n+'a%d'%i,v,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],coll)
    for i in range(1,8): box(n+'v%d'%i,XN[i]+dx-.17,XN[i]+dx+.17,y-t,y+t,5.2,ZN[i]-.3,coll)
def build(coll):
    N=17.3; C=[5.3,-6.7,-18.7,-30.7,-42.7,-54.7,-66.7,-78.7,-90.7]
    quad('floor',[(-90,-110,0),(90,-110,0),(90,60,0),(-90,60,0)],coll)
    box('kerb',-3.6,33,14.6,N,-.1,.2,coll)
    quad('wallN',[(-9.2,N,0),(34,N,0),(34,N,9),(-9.2,N,9)],coll)
    quad('wallW1',[(-9.2,11,0),(-9.2,N,0),(-9.2,N,9),(-9.2,11,9)],coll); quad('wallW2',[(-33.5,11,0),(-9.2,11,0),(-9.2,11,9),(-33.5,11,9)],coll)
    quad('wallW3',[(-33.5,11,0),(-33.5,-8,0),(-33.5,-8,9),(-33.5,11,9)],coll); quad('wallW4',[(-29.5,-8,0),(-29.5,-110,0),(-29.5,-110,9),(-29.5,-8,9)],coll); quad('wallW5',[(-33.5,-8,0),(-29.5,-8,0),(-29.5,-8,9),(-33.5,-8,9)],coll)
    quad('wallE1',[(33.5,5.3,0),(33.5,N,0),(33.5,N,9),(33.5,5.3,9)],coll); quad('wallE2',[(40,-24,0),(40,6,0),(40,6,9),(40,-24,9)],coll); quad('wallE3',[(31,-110,0),(31,-24,0),(31,-24,9),(31,-110,9)],coll); quad('wallE4',[(31,-24,0),(40,-24,0),(40,-24,9),(31,-24,9)],coll); quad('wallE5',[(33.5,5.3,0),(40,5.3,0),(40,5.3,9),(33.5,5.3,9)],coll)
    quad('wallS',[(-90,-104,0),(90,-104,0),(90,-104,9),(-90,-104,9)],coll)
    for dx in(-24.2,0,24.2):
        v=[];f=[]
        for x,z in zip(XN,ZN): v+=[(x+dx,-110,z+.12),(x+dx,18,z+.12)]
        for i in range(8): f.append((2*i,2*i+1,2*i+3,2*i+2))
        mesh('roof%d'%dx,v,f,coll)
        for y in C[:3 if dx==0 else 2]: truss(y,dx,coll)
        if dx==0: truss(N-.05,dx,coll,.06)
    for y in C:
        for x in(-9.3,15.0):
            e=.28 if (x<0 and y>0) else 0; box('col%.0f_%.0f'%(x,y),x-.33+e,x+.33+e,y-.36+e*.7,y+.36+e*.7,0,4.9,coll)
    for y in(-6.7,-18.7): box('curb%.0f'%y,-10.2,-8.6,y-12,y+.7,-.1,.12,coll)
    u=np.array([.147,-.989]); u/=np.linalg.norm(u); r=np.array([-u[1],u[0]]); A=np.array([6.42,-10.45]); B=A+r*2.4
    v=[(*p,z) for p in(A,B,A+u*9.1,B+u*9.1) for z in(.01,2.8)]; mesh('bus',v,[(0,1,3,2),(4,6,7,5),(0,4,5,1),(2,3,7,6),(0,2,6,4),(1,5,7,3)],coll)
OCC=('col','truss','bus','curb')
