from modexp import *
import sys
def info2(F,t,cls=None):
    F=np.stack([f.ravel() for f in F]+[np.ones(F[0].size)],1).astype(np.float64); t=t.ravel()*2.-1; n=len(t)
    cls=np.zeros(n,int) if cls is None else cls.ravel(); tot=0;er=0
    tr=rng.random(n)<.4
    for c in np.unique(cls):
        k=cls==c; a=k&tr; w=np.linalg.lstsq(F[a],t[a],rcond=None)[0]; z=F@w
        m1,m0=z[a&(t>0)].mean(),z[a&(t<0)].mean(); s2=(z[a]-np.where(t[a]>0,m1,m0)).var(); l=np.clip((z-(m1+m0)/2)*(m1-m0)/s2*2,-30,30)/1
        b=k&~tr; l=l[b]/1; tt=t[b]; tot+=np.log2(1+np.exp(-tt*l)).sum(); er+=((l>0)!=(tt>0)).sum()
    m=(~tr).sum(); return 1-tot/m, er/m
nb=lambda b,r=1:[ (lambda P:P[r+j:r+j+b.shape[0],r+i:r+i+b.shape[1]])(np.pad(b*2.-1,r,mode='edge')) for j in range(-r,r+1) for i in range(-r,r+1)]
if __name__!='__main__': sys.argv=['x','1']
cb=float(sys.argv[1]); kw=eval(sys.argv[2]) if len(sys.argv)>2 else {}
for p in ([1.8,2.1,2.4,2.8,3.2] if __name__=='__main__' else []):
    Y,U,V,x,y,bits,H,GW,GH=cap('c8',p,cblur=cb,**kw); FL,S=feats_l(Y,x,y); cx,cy=(x-.5)/2,(y-.5)/2
    FU,_=feats_l(U,cx,cy); FV,_=feats_l(V,cx,cy); C=FL+FU+FV; R,G,B=[bits[...,i] for i in range(3)]
    a=info2(C,G); b=info2(C+nb(G),R,G); c=info2(C+nb(G)+nb(R),B,G*2+R); r0=info2(C,R); b0=info2(C,B)
    cc=info2(C+nb(G),B,G)
    print(f'cb{cb} p{p}: G {a[0]:.2f}({a[1]*100:.1f}%) R|G {b[0]:.2f}({b[1]*100:.1f}%) B|G {cc[0]:.2f} B|GR {c[0]:.2f}({c[1]*100:.1f}%)  plain R {r0[0]:.2f} B {b0[0]:.2f}  total {(a[0]+b[0]+c[0])/p/p:.3f} b/px',flush=True)
