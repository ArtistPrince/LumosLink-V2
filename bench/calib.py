# naive nearest-colour receiver (what published phone tests used, roughly) to tune the channel
import numpy as np, sys, itertools
from modexp import *
import modexp
PAL={'c4':np.array(eval(sys.argv[1]) if len(sys.argv)>1 else [[0,0,0],[0,255,255],[255,0,255],[255,255,0]]),'c8':np.array([[r,g,b] for r in(0,255) for g in(0,255) for b in(0,255)])}
def cer(m,p,**kw):
    pal=PAL[m]
    def mk(mode,GW,GH,par): 
        i=modexp.rng.integers(0,len(pal),(GH,GW)); return pal[i].astype(np.uint8),i
    old=modexp.make; modexp.make=mk
    Y,U,V,x,y,i,H,GW,GH=cap('x',p,**kw); modexp.make=old
    f=lambda a,x,y:map_coordinates(a,[y,x],order=1,mode='nearest')
    F=np.stack([f(Y,x,y),f(U,(x-.5)/2,(y-.5)/2),f(V,(x-.5)/2,(y-.5)/2)],-1); 
    mu=np.stack([F[i==k].mean(0) for k in range(len(pal))]); d=((F[:,:,None]-mu)**2*np.array([1,1.5,1.5])).sum(-1); return (d.argmin(-1)!=i).mean()
if __name__=='__main__':
    for blur in(.7,.9):
      for cb in(0.8,1.2,1.6):
        kw=dict(blur=blur,cblur=cb,ewhite=1200,sharpen=.6)
        print(blur,cb,'c4',[f'{p}:{cer("c4",p,**kw)*100:.1f}%' for p in(2.8,3.3,3.5,4.2)],'c8',[f'{p}:{cer("c8",p,**kw)*100:.1f}%' for p in(3.4,4.1)],flush=True)
