import numpy as np, sys
from simlib import *
from scipy.ndimage import map_coordinates
rng=np.random.default_rng(1)
def yc(L,A,B,yd,yb,a,b):
    Y=np.where(L,yb,yd); Cb=A*a; Cr=B*b
    return np.clip(np.stack([Y+1.402*Cr,Y-.344*Cb-.714*Cr,Y+1.772*Cb],-1),0,255)
def make(mode,GW,GH,par):
    if mode=='c8':
        bits=rng.integers(0,2,(GH,GW,3)); return (bits*255).astype(np.uint8),bits
    if mode=='bw':
        b=rng.integers(0,2,(GH,GW)); return np.repeat((b*255)[...,None],3,2).astype(np.uint8),b
    if mode=='yc':
        L=rng.integers(0,2,(GH,GW)); nl=par.get('nl',2)
        q=rng.integers(0,nl,(GH//2,GW//2,2)); v=(q/(nl-1)*2-1).repeat(2,0).repeat(2,1)
        return yc(L,v[...,0],v[...,1],par['yd'],par['yb'],par['a'],par['b']).astype(np.uint8),(L,q)
def cap(mode,p,camW=1920,camH=1080,par={},**kw):
    s=4 if p*1.0<6 else 6
    GW=int(camW*.9/p)//2*2; GH=int(camH*.9/p)//2*2
    cells,bits=make(mode,GW,GH,par); fr=cells.repeat(s,0).repeat(s,1)[None]
    kw={'k1':0,**kw}
    fill=1.0*min(GW*p/camW if GW/camW>GH/camH else GH*p/camH,1)
    o,q,sc=capture(fr,0,0.02,1,fill=fill,W=camW,H=camH,readout=.001,**kw)
    H=homog([(0,0),(GW,0),(GW,GH),(0,GH)],q).reshape(3,3)
    X,Yv=np.meshgrid(np.arange(GW)+.5,np.arange(GH)+.5); d=H[2,0]*X+H[2,1]*Yv+H[2,2]
    x=(H[0,0]*X+H[0,1]*Yv+H[0,2])/d-.5; y=(H[1,0]*X+H[1,1]*Yv+H[1,2])/d-.5
    n=camW*camH; Y=o[:n].reshape(camH,camW).astype(np.float32); U=o[n:n*5//4].reshape(camH//2,-1).astype(np.float32); V=o[n*5//4:].reshape(camH//2,-1).astype(np.float32)
    return Y,U,V,x,y,bits,H,GW,GH
def feats_l(Y,x,y,r=1):
    S=map_coordinates(Y,[y,x],order=1,mode='nearest'); P=np.pad(S,r,mode='edge'); GH,GW=S.shape
    return [P[r+j:r+j+GH,r+i:r+i+GW] for j in range(-r,r+1) for i in range(-r,r+1)],S
def info(F,t):
    F=np.stack([f.ravel() for f in F]+[np.ones(F[0].size)],1).astype(np.float64); t=t.ravel()*2.-1; n=len(t); tr=rng.random(n)<.3
    w=np.linalg.lstsq(F[tr],t[tr],rcond=None)[0]; z=F@w
    # calibrated LLR through class-conditional gaussians
    m1,m0=z[tr&(t>0)].mean(),z[tr&(t<0)].mean(); s2=(z[tr]-np.where(t[tr]>0,m1,m0)).var(); llr=(z-(m1+m0)/2)*(m1-m0)/s2
    I=1-np.mean(np.log2(1+np.exp(-t[~tr]*np.clip(llr[~tr],-30,30)))); return I,np.mean((z[~tr]>(m1+m0)/2)!=(t[~tr]>0))
def run(mode,p,par={},**kw):
    Y,U,V,x,y,bits,H,GW,GH=cap(mode,p,par=par,**kw); FL,S=feats_l(Y,x,y); cx,cy=(x-.5)/2,(y-.5)/2
    if mode=='bw': I,e=info(FL,bits); return I,(I,),(e,)
    if mode=='c8':
        FU,_=feats_l(U,cx,cy); FV,_=feats_l(V,cx,cy); r=[info(FL+FU+FV,bits[...,c]) for c in range(3)]; return sum(a for a,_ in r),[a for a,_ in r],[b for _,b in r]
    L,q=bits; m=lambda a:a.reshape(GH//2,2,GW//2,2).mean((1,3)); bx,by=(m(x)-.5)/2,(m(y)-.5)/2
    FU,_=feats_l(U,bx,by); FV,_=feats_l(V,bx,by); up=lambda a:a.repeat(2,0).repeat(2,1)
    i0,e0=info(FL+[up(FU[4]),up(FV[4])],L)
    Ls=[S[0::2,0::2],S[0::2,1::2],S[1::2,0::2],S[1::2,1::2]]
    nl=par.get('nl',2); res=[(i0,e0)]; tot=i0
    for c in range(2):
        if nl==2: i,e=info(FU+FV+Ls,q[...,c]); res.append((i,e)); tot+=i/4
        else:
            for t in ((q[...,c]>=nl/2),): i,e=info(FU+FV+Ls,t); res.append((i,e)); tot+=i/4
    return tot,[a for a,_ in res],[b for _,b in res]
if __name__=='__main__':
    for p in [2.0,2.4,2.8,3.2,3.6,4.2,5]:
        out=[f'{p:.1f}']
        for name,mode,par in [('bw','bw',{}),('c8','c8',{}),('yc1','yc',dict(yd=70,yb=185,a=39,b=50)),('yc2','yc',dict(yd=50,yb=205,a=28,b=35)),('yc3','yc',dict(yd=90,yb=165,a=50,b=62))]:
            t,i,e=run(mode,p,par); out.append(f'{name}: {t/p/p:.3f}b/px [{" ".join("%.2f"%k for k in i)}]')
        print(' | '.join(out),flush=True)
