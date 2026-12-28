"""A beast = one mesh made from joe's picked picture, bound to the film's skeleton names, with the picture itself as its surface."""
import numpy as np, json, os, sys, cv2
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import rig; from rig import S,T,Rx,Ry,Rz,at,unit,V
from fit import cam,ply
CFG=dict(
 wolf=dict(scale=2.95,gather=.35,ridge=(425,770),fangs=[('head',(113,404),.25,(.10,-1),(111,424),.055),('jaw',(134,428),.22,(-.02,1),(111,424),.05),('head',(150,398),.17,(0,-1),(111,424),.04),('head',(170,390),.15,(0,-1),(111,424),.036),('jaw',(158,424),.15,(0,1),(111,424),.036),('jaw',(176,412),.14,(0,1),(111,424),.036)],wide=1.22,thick=1.2,
  F=dict(j=[(418,420),(462,612),(428,858),(392,942)],z=.24,bend=.85), H=dict(j=[(712,455),(672,612),(785,742),(745,942)],z=.25), hock=(785,742),
  neck=(330,345), skull=(262,318), snout=(95,392), jaw=(238,372),jawopen=30,headsize=1.16,eyes=[(175,320,4.5)],slots=[(446,650,10),(462,690,8),(440,742,10),(455,790,8),(432,835,9),(405,500,9),(690,628,8),(735,700,8),(776,800,9),(756,845,7),(470,395,8)], jawline=[(300,380),(222,368),(196,392),(150,430),(118,446),(60,452)],
  tail=[(752,352),(800,430),(838,520),(872,605),(912,668),(958,672),(972,575)], mid=(560,430), waist=610),
 rhino=dict(scale=3.3,gather=.3,wide=1.08,thick=1.1,
  F=dict(j=[(452, 452), (447, 626), (407, 833), (395, 922)],z=.25), H=dict(j=[(833, 452), (811, 649), (875, 753), (838, 899)],z=.25),
  neck=(350, 428), skull=(273, 442), snout=(118, 574), jaw=(224, 568), jawopen=8, eyes=[(198, 500, 6)],
  jawline=[(292, 570), (218, 565), (184, 576), (164, 602), (156, 625), (113, 636)], tail=[(902, 442), (911, 508), (913, 565), (913, 621), (913, 678), (913, 734), (913, 791)], mid=(649, 489)))
CFG['rhino']['tailmask']=lambda p,l,t:0*l
CFG['rhino']['F'].update(gate=lambda p,l:ss((p[:,1]-622)/8+.5)*np.maximum(ss((l-.07)/.05+.5),ss((p[:,1]-690)/30))*(p[:,0]<540)*ss((p[:,0]-(300-(p[:,1]>800)*40))/14+.5),sole=835)
CFG['rhino']['H'].update(gate=lambda p,l:ss((p[:,1]-(640-(p[:,0]-810)*.12))/8+.5)*np.maximum(ss((l-.07)/.05+.5),ss((p[:,1]-690)/30))*(p[:,0]>=640),sole=805)
CFG['rhino']['headbot']=700; CFG['rhino']['open']=True
def ss(x): x=np.clip(x,0,1); return x*x*(3-2*x)
class Bind:
    def __init__(s,kind,mesh,fitf,cfg=None):
        s.k=kind; c=s.c=cfg or CFG[kind]; v,f=ply(mesh); s.p=np.array(json.load(open(fitf))); s.f=f; s.m=v; s.g=np.percentile(v[:,1],.05); S=c['scale']; s.S=S
        s.wy=c.get('wide',1.); s.v=np.stack([-v[:,0]*S,v[:,2]*S*s.wy,(v[:,1]-s.g)*S],1); z_=np.load(mesh[:-4]+'.npz'); w=s.src=z_['src']; s.istail=z_['tail']; s.px,s.d=cam(s.p,w); s.px*=1024
        if 'ridge' in c: # taller back spikes
            x,y,z=s.v.T; l=np.abs(y)/s.wy/S; a0,a1=c['ridge']; k=(s.px[:,0]>a0)&(s.px[:,0]<a1)&(l<.15)&~s.istail; X=np.linspace(x[k].min(),x[k].max(),90); top=np.array([z[k&(np.abs(x-u)<.05)].max() if (k&(np.abs(x-u)<.05)).any() else np.nan for u in X]); ok=~np.isnan(top); top=np.interp(X,X[ok],top[ok]); lo=np.array([top[max(0,i-7):i+8].min() for i in range(90)]); lo=np.convolve(np.pad(lo,8,'edge'),np.ones(17)/17,'valid')-.03; h=np.clip(z-np.interp(x,X,lo),0,.5)*k; s.v[:,2]+=h*.75*ss((.15-l)/.05)*ss((s.px[:,0]-a0)/40)
        J=lambda q,z:s.unpx(q,z)
        s.J={q:[J(a,c[q]['z']) for a in c[q]['j']] for q in 'FH'}
        for q in 'FH': s.J[q][3][2]=0
        s.neck=J(c['neck'],0); s.skull=J(c['skull'],0); s.snout=J(c['snout'],0); s.jaw=J(c['jaw'],0); s.tail=[J(a,0) for a in c['tail']]; s.mid=J(c['mid'],0); s.x0=(s.J['F'][0][0]+s.J['H'][0][0])/2
    def unpx(s,q,z):
        """picture point -> robot point on the vertical plane at half width z (mesh units)"""
        x=np.zeros(2)
        for _ in range(25):
            b=np.array([[x[0],x[1],z],[x[0]+1e-3,x[1],z],[x[0],x[1]+1e-3,z]]); r=cam(s.p,b)[0]*1024; Jc=np.stack([(r[1]-r[0])/1e-3,(r[2]-r[0])/1e-3],1); x=x+np.linalg.solve(Jc,np.array(q,float)-r[0])
        return V(-x[0]*s.S,z*s.S*s.wy,(x[1]-s.g)*s.S)
    def constants(s):
        """numbers that replace the ones in rig.Robot for this body"""
        F,H=s.J['F'],s.J['H']; o=V(s.x0,0,0); Hh=s.mid[2]; c=dict(H=Hh,hip={},L={},ank={},foot0={})
        for q,j in (('F',F),('H',H)): c['hip'][q]=j[0]-o-V(0,0,Hh); c['L'][q]=(float(np.linalg.norm(j[1]-j[0])),float(np.linalg.norm(j[2]-j[1]))); c['ank'][q]=(j[2]-j[3])*V(1,0,1); c['foot0'][q]=(j[3]-o)*V(1,1,0)
        c['neckb']=s.neck-o-V(0,0,Hh); c['nl']=float(np.linalg.norm(s.skull-s.neck)); a=s.snout-s.skull; s.hp=np.degrees(np.arctan2(a[2],a[0])); a=s.skull-s.neck; s.np_=np.degrees(np.arctan2(a[2],a[0])); r=Ry(s.hp)[:3,:3]; c['jp']=r@(s.jaw-s.skull); return c
    def bind(s):
        """rest matrix of every part in the picture's own pose"""
        B=T(s.x0,0,s.mid[2]); o=dict(hip=B,chest=B.copy()); N=T(s.neck)@Ry(-s.np_); o['neck']=N; Hd=T(s.skull)@Ry(-s.hp); o['head']=Hd; o['jaw']=T(s.jaw)@Ry(-s.hp)
        def seg(a,b): x=unit(b-a); y=V(0,1,0); y=unit(y-x*(x@y)); m=np.eye(4); m[:3,0]=x;m[:3,1]=y;m[:3,2]=np.cross(x,y);m[:3,3]=a; return m
        for q in 'FH':
            for l,sd in ((q+'L',1),(q+'R',-1)):
                j=[p*V(1,sd,1) for p in s.J[q]]; o[l+'1']=seg(j[0],j[1]);o[l+'2']=seg(j[1],j[2]);o[l+'3']=seg(j[2],j[3]+V(0,0,.08));o[l+'4']=T(j[3])
        for i in range(6): a,b=s.tail[i],s.tail[i+1]; m=seg(a,b); m[:3,1]=(0,-1,0); m[:3,2]=np.cross(m[:3,0],m[:3,1]); o[f't{i}']=m
        return o
class Beast(rig.Robot):
    def __init__(s,kind,const,binds): s.k=kind; s.parts={}; s.B=binds; [setattr(s,k,v) for k,v in const.items()]
    def solve(s,P):
        k=s.k; s.k='beast'; o=rig.Robot.solve(s,P); s.k=k; g=lambda q,d=0.:P.get(q,d)
        if 't0' in s.B: # tail keeps the picture's curve; pose values swing it around that
            t0=o['hip']@np.linalg.inv(s.B['hip'])@s.B['t0']; t=t0@Ry((g('tail',-20)+20)*.6)@Rz(-g('twag')) ; o['t0']=t
            for i in range(1,6): t=t@np.linalg.inv(s.B[f't{i-1}'])@s.B[f't{i}']@Ry((g('tcurl',8)-8)*.5)@Rz(-g('twag')*.8); o[f't{i}']=t
        return o
    def skin(s,o,v,W,names):
        M=np.stack([o[n]@np.linalg.inv(s.B[n]) for n in names]); out=np.zeros_like(v); vh=np.c_[v,np.ones(len(v))]
        for i in range(len(names)):
            w=W[:,i]; k=w>1e-4; out[k]+=w[k,None]*(vh[k]@M[i,:3].T)
        return out
FILM=dict(wolf=dict(H=2.95,hip=dict(F=V(1.2,.58,-.2),H=V(-1.7,.5,.05)),neckb=V(1.55,0,.45),nl=1.15),
 rhino=dict(H=2.75,hip=dict(F=V(1.65,1.0,-.15),H=V(-1.95,.95,0)),neckb=V(2.25,0,.35),nl=1.0))
def roomy(P,F4,R,j,least):
    '''a lifted foot never folds up inside the thicker body: push it out, but not into the floor'''
    need=least*np.linalg.norm(j[2]-j[0]); d=P[2]-P[0]; n=np.linalg.norm(d)
    if n<need:
        u=unit(unit(d)*.5-R[:3,2]*.8); a=d@u; t=-a+np.sqrt(max(0,a*a-n*n+need*need)); m=u*t
        if F4[2,3]+m[2]<0: m[2]=min(0,-F4[2,3])
        if F4[2,3]<.04: m=m*0
        P=[P[0],P[1]+m*.5,P[2]+m,P[3]+m]; F4=T(m)@F4
    return P,F4
def follow(b,o,reach=.5):
    """film part matrices -> matrices that carry this body along: joints land exactly on the film's joints, bones stretch lengthwise only"""
    c=FILM[b.k]; B=b.bind(); k=b.constants(); A={}; m=lambda n,q:o[n]@q@np.linalg.inv(B[n])
    gt=b.c.get('gather',0); dF=(c['hip']['F']-k['hip']['F'])*V(1,0,1)-V(gt,0,0); dH=(c['hip']['H']-k['hip']['H'])*V(1,0,1)+V(gt,0,0); lf=b.c.get('lift',(0,0)); A['chest']=m('chest',T(dF)); A['hip']=m('hip',T(dH))
    for q_,l_ in(('chest',lf[0]),('hip',lf[1])): A[q_]=T((0,0,l_))@A[q_] # stand as tall as the picture does
    ln=k['nl']+(c['nl']-k['nl'])*reach; nb=at(A['chest'],b.neck); N=o['neck'].copy(); N[:3,3]=nb; A['neck']=N@S(ln/k['nl'],1,1)@np.linalg.inv(B['neck']); Hd=o['head'].copy(); Hd[:3,3]=at(N,(ln,0,0)); A['head']=Hd@S(*[b.c.get('headsize',1.)]*3)@np.linalg.inv(B['head'])
    J=Hd@np.linalg.inv(o['head'])@o['jaw']; J[:3,3]=at(A['head'],b.jaw); rest=b.c.get('jawopen',20); A['jaw']=J@Ry(-rest)@S(*[b.c.get('headsize',1.)]*3)@np.linalg.inv(B['jaw'])
    for q in 'FH':
        for l,sd in ((q+'L',1),(q+'R',-1)):
            R='chest' if q=='F' else 'hip'; h=at(A[R],b.J[q][0]*V(1,sd,1)); sh=o[R][:3,0]*V(1,1,0)*(-gt if q=='F' else gt); F4=T(sh)@o[l+'4']; P=[h]+[o[l+i][:3,3]+sh for i in '23']+[at(F4,(0,0,.08))]; P,F4=roomy(P,F4,o[R],b.J[q],b.c[q].get('least',.72)); bd=b.c[q].get('bend',1.); u_=np.linalg.norm(j0[1]-j0[0])/(np.linalg.norm(j0[1]-j0[0])+np.linalg.norm(j0[2]-j0[1])) if (j0:=b.J[q]) else 0; P[1]=P[1]*bd+(P[0]+(P[2]-P[0])*u_)*(1-bd); y0=o[l+'1'][:3,1]
            if b.c.get('own'): # keep this animal's own bone lengths: bend the knee instead of stretching the bone
                l1,l2=(np.linalg.norm(j0[i+1]-j0[i]) for i in(0,1)); d_=P[2]-P[0]; D=np.linalg.norm(d_); k_=max(1.,D/(.985*(l1+l2))); l1*=k_; l2*=k_; D=max(D,abs(l1-l2)*1.02); u=d_/np.linalg.norm(d_); e=P[1]-P[0]; e=e-u*(e@u); e=e if np.linalg.norm(e)>.02 else o[R][:3,0]*(-1 if q=='F' else 1); e=unit(e-u*(e@u)); a_=(l1*l1-l2*l2+D*D)/(2*D); P[1]=P[0]+u*a_+e*np.sqrt(max(0,l1*l1-a_*a_)); b.stretch=getattr(b,'stretch',[]); b.stretch.append((l,round(float(k_),2)))
            for i in range(3):
                x=unit(P[i+1]-P[i]); y=unit(y0-x*(x@y0)); M=np.eye(4); M[:3,0]=x;M[:3,1]=y;M[:3,2]=np.cross(x,y);M[:3,3]=P[i]; j=[p*V(1,sd,1) for p in b.J[q]]; j[3]=j[3]+V(0,0,.08); r=np.linalg.norm(P[i+1]-P[i])/np.linalg.norm(j[i+1]-j[i]); A[l+str(i+1)]=M@S(r,b.c.get('thick',1.)**.5,b.c.get('thick',1.))@np.linalg.inv(B[l+str(i+1)])
            A[l+'4']=F4@S(b.c.get('thick',1.)**.6,b.c.get('thick',1.)**.6,1)@np.linalg.inv(B[l+'4'])
    p=at(A['hip'],b.tail[0]); src=[o.get(f't{i}') for i in range(6)]
    for i in range(6):
        if src[i] is None: # rhino: the tail just hangs from the hip
            A[f't{i}']=A['hip']; continue
        # the picture's own droop plus the film's sway: half way between hanging and the film's tail
        a=(A['hip']@B[f't{i}'])[:3,:3]; f_=src[i][:3,:3]; x=unit(a[:,0]*.45+f_[:,0]*.55); y=f_[:,1] if a[:,1]@f_[:,1]>0 else -f_[:,1]; y=unit(y-x*(x@y)); M=np.eye(4); M[:3,0]=x;M[:3,1]=y;M[:3,2]=np.cross(x,y);M[:3,3]=p; A[f't{i}']=M@np.linalg.inv(B[f't{i}']); p=at(M,(np.linalg.norm(b.tail[i+1]-b.tail[i]),0,0))
    return A
def stand(b,neck=12,head=8,jaw=6):
    '''the picture's own stance with the head carried lower'''
    b.constants(); B=b.bind(); A={k:np.eye(4) for k in B}; N=B['neck']@Ry(neck); H=N@np.linalg.inv(B['neck'])@B['head']@Ry(head); A['neck']=N@np.linalg.inv(B['neck']); A['head']=H@S(*[b.c.get('headsize',1.)]*3)@np.linalg.inv(B['head']); A['jaw']=A['head']@B['jaw']@Ry(jaw)@np.linalg.inv(B['jaw']); t=b.c.get('thick',1.)
    for l in ('FL','FR','HL','HR'):
        for i in '123': A[l+i]=B[l+i]@S(1,t**.5,t)@np.linalg.inv(B[l+i])
        A[l+'4']=B[l+'4']@S(t**.6,t**.6,1)@np.linalg.inv(B[l+'4'])
    return A
def joints(b,f,W,names,uv,vis):
    '''part the skin where a leg meets its shoulder plate and put a solid iron upper leg inside, so nothing stretches at full gallop'''
    if not b.c.get('open'): return b.v,f,W,uv,vis
    li=[i for i,n in enumerate(names) if n[0] in 'FH' and n[1] in 'LR']; g=W[:,li].sum(1)>.5; f=f[(g[f].sum(1)%3)==0]; W=W.copy(); q=np.zeros_like(W); q[:,li]=W[:,li]; r=W-q; W=np.where(g[:,None],q,r); W/=W.sum(1,keepdims=True)+1e-9; V_,F_,W_=[b.v],[f],[W]; n=len(b.v)
    for l in ('FL','FR','HL','HR'):
        sd=1 if l[1]=='L' else -1; j=[p*V(1,sd,1) for p in b.J[l[0]]]; k=names.index(l+'2'); m=W[:,k]>.9; near=m&(np.linalg.norm(b.v-j[1],axis=1)<1.1); c=b.v[near]; ctr=np.median(c,0); rad=np.percentile(np.linalg.norm((c-ctr)[:,:2],axis=1),60)*.93; ax=unit(j[1]-j[0]); e1=unit(np.cross(ax,(0,1,0))); e2=np.cross(ax,e1); off=ctr-j[1]; off=off-ax*(off@ax); off=off*(.4 if l[0]=='H' else 1); rows=26; cols=40; hi=l[0]=='H'; rad*=.80 if hi else 1.; t0=.55 if hi else -.15; L=np.linalg.norm(j[1]-j[0]); P=[]
        for i in range(rows):
            t=i/(rows-1); h_=t0*L+t*((1-t0)*L+rad*.9); rr=rad*min(1,.55+t*2.2)*np.sqrt(max(0,1-max(0,(h_-L)/(rad*.9))**2))*(1.08-.08*t)*(1-.035*(i%5==0)); P+=[j[0]+ax*h_+off+rr*(e1*np.cos(a)+e2*np.sin(a)) for a in np.linspace(0,2*np.pi,cols,endpoint=False)]
        F_.append(np.array([t_ for i in range(rows-1) for a in range(cols) for t_ in ((n+i*cols+a,n+i*cols+(a+1)%cols,n+(i+1)*cols+a),(n+i*cols+(a+1)%cols,n+(i+1)*cols+(a+1)%cols,n+(i+1)*cols+a))])); w=np.zeros((rows*cols,W.shape[1])); w[:,names.index(l+'1')]=1; V_.append(np.array(P)); W_.append(w); n+=rows*cols
    a=n-len(b.v); return np.concatenate(V_),np.concatenate(F_),np.concatenate(W_),np.r_[uv,np.zeros((a,2))],np.r_[vis,np.zeros(a)]
def fangs(b,f,W,names,uv,vis):
    'solid ivory teeth, bigger than the generated ones'
    V_,F_,W_,U_=[b.v],[f],[W],[uv]; n=len(b.v)
    for part,q,L,d,tp,r in b.c.get('fangs',[]):
        near=(np.hypot(*(b.px-q).T)<9)&~b.istail; hw=np.percentile(np.abs(b.v[near,1]),70)*.86; p=b.unpx(q,0)
        for sd in (1,-1):
            ax=unit(V(d[0],0,d[1])); o=V(p[0],sd*hw,p[2])-ax*L*.22; e1=V(0,1,0); e2=np.cross(ax,e1); P=[]; R_,C_=9,12
            for i in range(R_):
                t=i/(R_-1); rr=r*(1-t)**.75+.002; c=o+ax*L*1.2*t+V(-.16,0,0)*L*t*t; P+=[c+rr*(e1*np.cos(a)*.8+e2*np.sin(a)) for a in np.linspace(0,2*np.pi,C_,endpoint=False)]
            F_.append(np.array([t_ for i in range(R_-1) for a in range(C_) for t_ in ((n+i*C_+a,n+i*C_+(a+1)%C_,n+(i+1)*C_+a),(n+i*C_+(a+1)%C_,n+(i+1)*C_+(a+1)%C_,n+(i+1)*C_+a))])); w=np.zeros((R_*C_,W.shape[1])); w[:,names.index(part)]=1; W_.append(w); V_.append(np.array(P)); U_.append(np.tile(np.array(tp)/1024,(R_*C_,1))); n+=R_*C_
    a=n-len(b.v); return np.concatenate(V_),np.concatenate(F_),np.concatenate(W_),np.concatenate(U_),np.r_[vis,np.ones(a)]
def deform(v,W,names,A):
    M=np.stack([A[n] for n in names]); vh=np.c_[v,np.ones(len(v))]; return np.einsum('vn,nij,vj->vi',W,M[:,:3],vh)
def plane(P,p,n,band): return ss(((P-p)@unit(np.asarray(n,float)))/band+.5)
def weights(b):
    """soft hand-over between neighbouring rigid parts, only close to the joints"""
    v=b.v; x,y,z=v.T; px=b.px; c=b.c; S=b.S; L=np.abs(y)/b.wy; W={}; vv=v*V(1,0,1)
    J={q:[p*V(1,0,1) for p in b.J[q]] for q in 'FH'}; left=y>0; rest=np.ones(len(v))
    def take(n,w): W[n]=rest*w; return rest*(1-w)
    # tail first, then head, then legs, then the body keeps the rest
    tl=[p*V(1,0,1) for p in b.tail]; d0=unit(tl[1]-tl[0]); r=plane(vv,tl[0]+d0*c.get('tailin',.12)*S/3.4,d0+V(-.35,0,0),.30*S/3.4)*(px[:,0]>c['tail'][0][0]-10)*c['tailmask'](px,L/S,b.istail); 
    seq=r; 
    for i in range(6):
        if i<5: d=unit(unit(tl[i+2]-tl[i+1])+unit(tl[i+1]-tl[i])); nx=plane(vv,tl[i+1],d,.35*S/3.4)*seq
        else: nx=0*seq
        W[f't{i}']=seq-nx; seq=nx
    rest=1-r
    hd=plane(v,b.skull+0,c.get('skulln',(1,0,-.12)),c.get('skullband',.16)*S/3.4)*(px[:,1]<c.get('headbot',560)); nk=plane(v,b.neck,c.get('neckn',(1,0,.25)),c.get('neckband',.45)*S/3.4)*(px[:,1]<c.get('headbot',560)); um=c['under'](px) if 'under' in c else 1; hd=hd*um; nk=nk*um; ear=c['ear'](px,L/S) if 'ear' in c else 0; hd=np.maximum(np.minimum(hd,nk),ear); nk=np.maximum(nk,ear)
    jl=np.array(c['jawline'],float); o_=np.argsort(jl[:,0]); under=px[:,1]-np.interp(px[:,0],jl[o_,0],jl[o_,1]); jw=ss(under/4+.5)*ss((c['jaw'][0]+c.get('jawband',16)-px[:,0])/ (2*c.get('jawband',16)))
    W['head']=rest*hd*(1-jw); W['jaw']=rest*hd*jw; W['neck']=rest*(nk-hd); rest=rest*(1-nk)
    for q in 'FH':
        j=J[q]; e=c[q]; g=e['gate'](px,L/S)*(~b.istail); d1,d2,d3=unit(j[1]-j[0]),unit(j[2]-j[1]),unit(j[3]-j[2]); k2=plane(vv,j[1],d1+d2,e.get('b1',.42)*S/3.4)*g; k3=plane(vv,j[2],d2+d3,e.get('b2',.30)*S/3.4)*k2; k4=ss((e['sole']+e.get('b3',10)-px[:,1])/(2*e.get('b3',10))); k4=(1-k4)*k3
        for l,m in ((q+'L',left),(q+'R',~left)): W[l+'1']=rest*m*(g-k2); W[l+'2']=rest*m*(k2-k3); W[l+'3']=rest*m*(k3-k4); W[l+'4']=rest*m*k4
        rest=rest*(1-g)
    h=ss((b.x0-x)/(1.0*S/3.4)+.5); W['hip']=rest*h; W['chest']=rest*(1-h); n=list(W); A=np.stack([W[k] for k in n],1); A/=A.sum(1,keepdims=True)
    if c.get('soften'): # spread the hand-over between leg and body along the surface, so no strip of skin is dragged
        import scipy.sparse as sp; N=len(v); f=b.f; e=np.r_[f[:,:2],f[:,1:],f[:,[2,0]]]; M=sp.coo_matrix((np.ones(2*len(e)),(np.r_[e[:,0],e[:,1]],np.r_[e[:,1],e[:,0]])),(N,N)).tocsr(); M.data[:]=1; M=sp.diags(1/np.maximum(np.asarray(M.sum(1)).ravel(),1))@M
        li=[i for i,k in enumerate(n) if k[0] in 'FH' and k[1] in 'LR']; bd=[n.index('chest'),n.index('hip')]; up=[n.index(q+'1') for q in('FL','FR','HL','HR')]; m=((A[:,up+bd].sum(1)>.6)&~b.istail).astype(float)[:,None]
        for _ in range(c['soften']): A=A*(1-m)+m*(.4*A+.6*(M@A))
        A/=A.sum(1,keepdims=True)
    return n,A
CFG['wolf'].update(gather=.4,own=True,lift=(.25,.05),soften=250) # Furnace's own proportions in every film pose
CFG['wolf']['tailmask']=lambda p,l,t:np.where(t,1.,(p[:,1]<430)*ss((p[:,0]-770)/24+.5)*ss((.13-l)/.05+.5))
CFG['wolf']['F'].update(gate=lambda p,l:ss((p[:,1]-(478+(p[:,0]-430)*.35))/70+.5)*ss((p[:,0]-372+(p[:,1]>560)*130)/14+.5)*np.maximum(ss((l-.10)/.05+.5),ss((p[:,1]-640)/40))*ss((512+(p[:,1]>620)*48-p[:,0])/26+.5),sole=868)
CFG['wolf']['H'].update(gate=lambda p,l:ss((p[:,1]-(560-(p[:,0]-705)*.1))/60+.5)*np.maximum(ss((l-.10-.05*(p[:,0]>755))/.04+.5),ss((p[:,1]-640)/40))*(p[:,0]>=560)*(p[:,0]<826),sole=868)
CFG['wolf']['ear']=lambda p,l:ss((276-p[:,0])/10+.5)*ss((262-p[:,1]+(276-p[:,0])*.3)/14+.5)
CFG['wolf']['under']=lambda p:np.maximum(ss((418-p[:,1])/36+.5),ss((250-p[:,0])/12+.5))
