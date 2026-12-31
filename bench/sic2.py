from modexp import *
from sic import nb
import sys
def ls(F,t,lam=1e-4):
    F=np.stack([f.ravel() for f in F]+[np.ones(F[0].size)],1).astype(np.float64); t=t.ravel()*2.-1; tr=rng.random(len(t))<.4
    A=F[tr].T@F[tr]; w=np.linalg.solve(A+lam*np.trace(A)/len(A)*np.eye(len(A)),F[tr].T@t[tr]); z=F@w; a=1-((z[tr]-t[tr])**2).mean(); l=2*z/(1-a); q=~tr
    return 1-np.log2(1+np.exp(np.clip(-t[q]*l[q],-50,50))).mean()
def sel(FL,FU,FV,k):
    pl=[0,1,2,3,4,5,6,7,8]; cr=[1,3,4,5,7]
    return FL+([FU[i] for i in cr]+[FV[i] for i in cr] if k==5 else FU+FV if k==9 else [FU[4],FV[4]])
def cl(sig,F): return [f*s for s in sig for f in F]
for cb,p in ((1.6,2.4),(4.,2.4),(4.,2.1)):
    Y,U,V,x,y,bits,H,GW,GH=cap('c8',p,cblur=cb); Y=(Y-128)/100;U=(U-128)/60;V=(V-128)/60
    FL,S=feats_l(Y,x,y); cx,cy=(x-.5)/2,(y-.5)/2; FU,_=feats_l(U,cx,cy); FV,_=feats_l(V,cx,cy); R,G,B=[bits[...,i]*2.-1 for i in range(3)]; g,r,b=G>0,R>0,B>0
    for k in(9,5,1):
        C=sel(FL,FU,FV,k); core=[FL[4],FU[4],FV[4],np.ones_like(FL[4])]
        o=[ls(C,g)]
        o+=[ls(C+nb(g),r), ls(C+nb(g)+cl([G],core),r)]
        D=C+nb(g)+nb(r); o+=[ls(D,b), ls(D+cl([G,R,G*R],core),b), ls(D+cl([G,R,G*R],core)+cl([G,R],[FL[i] for i in(1,3,5,7)]),b)]
        print(cb,p,'UVtaps',k,'G %.3f | R shared %.3f core-cls %.3f | B shared %.3f core-cls %.3f +nbr %.3f'%tuple(o),flush=True)
