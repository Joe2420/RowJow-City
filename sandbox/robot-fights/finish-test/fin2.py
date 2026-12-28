import sys; sys.argv=['x','a','b','0']
import cv2,numpy as np,subprocess,dust
from warp import moving
FR=range(124,153); W,H=1280,720; h,w=576,1024
inv=lambda v:(lambda y:(-(.59*y-.03)-np.sqrt(np.maximum((.59*y-.03)**2-4*(2.43*y-2.51)*.14*y,0)))/(2*(2.43*y-2.51)))(np.clip(v,0,.985)**2.2)
from tone import tone
im=[];PU=dust.PU
for f in FR:
    o=cv2.imread(f'/root/fin/o{f}.png')[...,::-1].astype(np.float32)/255; z=np.load(f'/root/fin/tex/{f:04d}.npz')['z'].astype(np.float32); lin=inv(o).astype(np.float32); dust.SPKL=np.zeros((h,w,3),np.float32)
    dust.PU=PU; a=dust.comp(f,lin.copy(),z); dust.PU=[]; b=dust.comp(f,lin.copy(),z); d=cv2.GaussianBlur((a-b).astype(np.float32),(0,0),1.2)*np.array([.62,.85,1.05],np.float32)*.8
    x=tone(np.maximum(lin+d,0)); im.append((x*255).clip(0,255).astype(np.uint8)[...,::-1].copy())
dis=cv2.DISOpticalFlow_create(1); g=[cv2.cvtColor(i,cv2.COLOR_BGR2GRAY) for i in im]; yy,xx=np.mgrid[0:h,0:w].astype(np.float32); out=[]
T=[cv2.cvtColor((tone(np.load(f'/root/fin/tex/{f:04d}.npz')['c'],2.2)*255).astype(np.uint8),cv2.COLOR_RGB2GRAY) for f in FR]
res=[]
for i,f in enumerate(FR):
    j=i+1 if i+1<len(im) else i-1; fl=dis.calc(T[i],T[j],None)*(1 if j>i else -1)
    if j>i:
        k=2 if False else 1; warp=cv2.remap(g[j].astype(np.float32),xx+fl[...,0],yy+fl[...,1],1); mv=moving(max(q for q in (124,131,138,145,152) if q<=f),f); e=cv2.GaussianBlur(warp,(0,0),4)-cv2.GaussianBlur(g[i].astype(np.float32),(0,0),4); res.append((f,round(float(np.abs(e[mv]).mean()),2),round(float(e[mv].mean()),2)))
    fl=np.clip(cv2.GaussianBlur(fl,(0,0),3),-70,70); a=0
    for t in np.linspace(-.15,.15,9): a=a+cv2.remap(im[i],xx+fl[...,0]*np.float32(t),yy+fl[...,1]*np.float32(t),1,borderMode=cv2.BORDER_REPLICATE).astype(np.float32)
    a=cv2.resize(a/9,(W,H),interpolation=cv2.INTER_LANCZOS4); a+=np.random.default_rng(f).normal(0,2.6,(H,W,1)); out.append(a.clip(0,255).astype(np.uint8)); cv2.imwrite(f'/root/fin/f{f}.png',out[-1])
print('brightness change per step on the robot (of 255): abs, mean',res)
def enc(fr,p,ss=None,dur=None,fps=24):
    c=['ffmpeg','-v','error','-y','-f','rawvideo','-pix_fmt','bgr24','-s','%dx%d'%(fr[0].shape[1],fr[0].shape[0]),'-r',str(fps),'-i','-']+(['-ss',str(ss),'-t',str(dur),'-i','/mnt/project-files/robot-fights/film2/take1/sound.wav','-c:a','aac','-b:a','192k'] if ss else [])+['-c:v','libx264','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart',p]; q=subprocess.Popen(c,stdin=subprocess.PIPE); [q.stdin.write(x.tobytes()) for x in fr]; q.stdin.close(); q.wait()
grey=[cv2.resize(cv2.imread(f'/tmp/fd/{f:04d}.jpg'),(W,H),interpolation=cv2.INTER_CUBIC) for f in FR]
enc(out,'/root/fin/one.mp4',124/24,29/24)
slow=[x for x in out for _ in range(3)]; sd=[np.vstack([a,b]) for a,b in zip(grey,out)]
enc(out*3+slow,'/root/fin/finish-test.mp4'); enc(sd*2+[x for x in sd for _ in range(3)],'/root/fin/compare.mp4')
