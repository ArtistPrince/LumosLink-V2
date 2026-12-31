#include "ll.h"
// Receiver: locate the grid, sample it, learn the camera from known cells, then peel the three
// colour planes one after another (green, red, blue), cancelling each decoded plane from the next.
typedef struct { const uint8_t*p; int W,H,S; } Img;
typedef struct { float x,y,m; int n; } Cand;
#define NF 48
static const int NFEAT[3]={20,32,48};
typedef struct {
  Img Y; const uint8_t*U,*V; int CS,CPX;           // chroma stride and pixel step (1 planar, 2 interleaved)
  Desc d; float dsu,dsv; int locked,young,lost; float cor[4][2];   // finder centres in order TL TR BL BR
  uint8_t db[4][72]; int dkey;
  uint8_t*thr; int thw,thh,thcap;
  float*SY,*SU,*SV,*BG,*BR; int8_t*ST; int cap; int GW,GH,ST_key;
  float mx[(MAXTX+1)*(MAXTY+1)],my[(MAXTX+1)*(MAXTY+1)],prx[(MAXTX+1)*(MAXTY+1)],pry[(MAXTX+1)*(MAXTY+1)]; uint8_t mok[(MAXTX+1)*(MAXTY+1)]; int havepr;
  float mw[(MAXTX+1)*(MAXTY+1)],mb[(MAXTX+1)*(MAXTY+1)];
  double A[3][NF][NF],B[3][NF],N[3]; float w[3][NF]; float mse[3];
  uint8_t*out; int nout; uint32_t recent[1<<16];
  float stats[32]; uint8_t tst[MAXTX*MAXTY];
} Ctx;
static inline float fabs1(float a){return a<0?-a:a;} static inline float clampf(float v,float a,float b){return v<a?a:v>b?b:v;}
static inline float bil(const uint8_t*p,int S,int W,int H,int st,float x,float y){ x-=.5f;y-=.5f; if(!(x>0))x=0; if(!(y>0))y=0; if(x>W-1.001f)x=W-1.001f; if(y>H-1.001f)y=H-1.001f; int X=(int)x,Y=(int)y; float a=x-X,b=y-Y; const uint8_t*q=p+Y*S+X*st; float t=q[0]+a*((float)q[st]-q[0]),u=q[S]+a*((float)q[S+st]-q[S]); return t+b*(u-t); }
static inline float lum(const Img*I,float x,float y){return bil(I->p,I->S,I->W,I->H,1,x,y);}
static int solve(double*A,double*b,int n){ // Gauss with pivoting, A n*n row major
  for(int i=0;i<n;i++){int p=i;double m=0;for(int r=i;r<n;r++){double v=A[r*n+i];v=v<0?-v:v;if(v>m){m=v;p=r;}} if(m<1e-12)return 0; if(p!=i){for(int c=0;c<n;c++){double t=A[i*n+c];A[i*n+c]=A[p*n+c];A[p*n+c]=t;}double t=b[i];b[i]=b[p];b[p]=t;}
    double q=1/A[i*n+i]; for(int r=i+1;r<n;r++){double f=A[r*n+i]*q;if(f==0)continue;for(int c=i;c<n;c++)A[r*n+c]-=f*A[i*n+c];b[r]-=f*b[i];}}
  for(int i=n-1;i>=0;i--){double s=b[i];for(int c=i+1;c<n;c++)s-=A[i*n+c]*b[c];b[i]=s/A[i*n+i];} return 1; }
static int homog(const float g[4][2],const float c[4][2],double*h){ double A[64]={0},b[8]; for(int i=0;i<4;i++){double x=g[i][0],y=g[i][1],u=c[i][0],v=c[i][1]; double*r=A+16*i; r[0]=x;r[1]=y;r[2]=1;r[6]=-u*x;r[7]=-u*y;b[2*i]=u; r+=8; r[3]=x;r[4]=y;r[5]=1;r[6]=-v*x;r[7]=-v*y;b[2*i+1]=v;} if(!solve(A,b,8))return 0; for(int i=0;i<8;i++)h[i]=b[i];h[8]=1;return 1; }
static inline void ap(const double*h,double x,double y,float*o){double d=1/(h[6]*x+h[7]*y+h[8]);o[0]=(h[0]*x+h[1]*y+h[2])*d;o[1]=(h[3]*x+h[4]*y+h[5])*d;}

// ---- finders
static void thrmap(Ctx*c,int x0,int y0,int x1,int y1){ const Img*I=&c->Y; int bw=(I->W+31)>>5,bh=(I->H+31)>>5; if(bw*bh*3>c->thcap){c->thcap=bw*bh*3;c->thr=ll_alloc(c->thcap);} c->thw=bw;c->thh=bh; uint8_t*mn=c->thr+bw*bh,*mx=mn+bw*bh;
  int bx0=x0>>5,by0=y0>>5,bx1=(x1-1)>>5,by1=(y1-1)>>5; bx0=bx0>0?bx0-1:0;by0=by0>0?by0-1:0;bx1=bx1<bw-1?bx1+1:bw-1;by1=by1<bh-1?by1+1:bh-1;
  for(int b=by0;b<=by1;b++)for(int a=bx0;a<=bx1;a++){int lo=255,hi=0;for(int y=b*32;y<b*32+32&&y<I->H;y+=3){const uint8_t*p=I->p+y*I->S;int e=a*32+32<I->W?a*32+32:I->W;for(int x=a*32+(y&1);x<e;x+=2){int v=p[x];lo=v<lo?v:lo;hi=v>hi?v:hi;}} mn[b*bw+a]=lo;mx[b*bw+a]=hi;}
  for(int b=by0;b<=by1;b++)for(int a=bx0;a<=bx1;a++){int lo=255,hi=0;for(int j=-1;j<=1;j++)for(int i=-1;i<=1;i++){int bb=b+j,aa=a+i;if(bb<by0||aa<bx0||bb>by1||aa>bx1)continue;int q=bb*bw+aa;lo=mn[q]<lo?mn[q]:lo;hi=mx[q]>hi?mx[q]:hi;} c->thr[b*bw+a]=(lo+hi)>>1;} }
static inline int thrat(const Ctx*c,float x,float y){int a=(int)x>>5,b=(int)y>>5;a=a<0?0:a>=c->thw?c->thw-1:a;b=b<0?0:b>=c->thh?c->thh-1:b;return c->thr[b*c->thw+a];}
// distance from a finder centre to the end of its dark core, light ring and dark ring along a direction
static int ray(const Ctx*c,float x,float y,float dx,float dy,float mx,float thr,float*t){ int k=0; float pv=lum(&c->Y,x,y); if(pv>=thr)return 0; for(float s=.5f;s<mx;s+=.5f){float v=lum(&c->Y,x+dx*s,y+dy*s); int cross=(k&1)?(v<thr&&pv>=thr):(v>=thr&&pv<thr); if(cross){t[k++]=s-.5f*(v-thr)/(v-pv+1e-6f); if(k==3)return 1;} pv=v;} return 0; }
static int ratio_ok(const float*a,const float*b){ float m=(a[2]+b[2])/7; if(m<1.6f)return 0; float core=a[0]+b[0]; if(fabs1(core-3*m)>1.1f*m)return 0; for(int q=0;q<2;q++){const float*t=q?b:a; if(fabs1(t[1]-t[0]-m)>.65f*m||fabs1(t[2]-t[1]-m)>.65f*m||fabs1(t[2]-3.5f*m)>.9f*m)return 0;} return 1; }
static int verify(const Ctx*c,float*x,float*y,float m,float*mo){ float thr=thrat(c,*x,*y); float a[3],b[3],e[3],f[3]; for(int it=0;it<3;it++){
    if(!ray(c,*x,*y,1,0,m*6,thr,a)||!ray(c,*x,*y,-1,0,m*6,thr,b))return 0; *x+=(a[2]-b[2])/2; if(!ray(c,*x,*y,0,1,m*6,thr,e)||!ray(c,*x,*y,0,-1,m*6,thr,f))return 0; *y+=(e[2]-f[2])/2; }
  if(!ratio_ok(a,b)||!ratio_ok(e,f))return 0; float mh=(a[2]+b[2])/7,mv=(e[2]+f[2])/7; if(mh>1.7f*mv||mv>1.7f*mh)return 0;
  if(!ray(c,*x,*y,.7071f,.7071f,m*8,thr,a)||!ray(c,*x,*y,-.7071f,-.7071f,m*8,thr,b)||!ray(c,*x,*y,.7071f,-.7071f,m*8,thr,a)||!ray(c,*x,*y,-.7071f,.7071f,m*8,thr,b))return 0; *mo=(mh+mv)/2; return 1; }
static int scan(Ctx*c,int x0,int y0,int x1,int y1,int step,Cand*cd,int max){ const Img*I=&c->Y; x0=x0<0?0:x0;y0=y0<0?0:y0;x1=x1>I->W?I->W:x1;y1=y1>I->H?I->H:y1; if(x1-x0<20||y1-y0<20)return 0; int n=0;
  for(int y=y0+step/2;y<y1;y+=step){ const uint8_t*p=I->p+y*I->S; const uint8_t*tr=c->thr+(y>>5)*c->thw; int r[5]={0},col=p[x0]<tr[x0>>5],run=0,k=0;
    for(int x=x0;x<x1;x++){ int v=p[x]<tr[x>>5]; if(v==col){run++;continue;} r[0]=r[1];r[1]=r[2];r[2]=r[3];r[3]=r[4];r[4]=run; k++; 
      if(col&&k>=5){ int tot=r[0]+r[1]+r[2]+r[3]+r[4]; if(tot>=11){ float m=tot/7.f; if(fabs1(r[2]-3*m)<1.3f*m&&fabs1(r[1]-m)<.8f*m&&fabs1(r[3]-m)<.8f*m&&fabs1(r[0]-m)<.9f*m&&fabs1(r[4]-m)<.9f*m){ float cx=x-r[4]-r[3]-r[2]*.5f,cy=y+.5f; int dup=0; for(int i=0;i<n;i++)if(fabs1(cd[i].x-cx)<cd[i].m*2.5f&&fabs1(cd[i].y-cy)<cd[i].m*2.5f){cd[i].n++;dup=1;break;}
            if(!dup){float mo; if(verify(c,&cx,&cy,m,&mo)){ for(int i=0;i<n;i++)if(fabs1(cd[i].x-cx)<cd[i].m*2.5f&&fabs1(cd[i].y-cy)<cd[i].m*2.5f)dup=1; if(!dup&&n<max){cd[n].x=cx;cd[n].y=cy;cd[n].m=mo;cd[n].n=1;n++;} }} } } }
      col=v;run=1; } }
  return n; }
static void gridpts(int tx,int ty,float g[4][2]){ int W=gridw(tx),H=gridw(ty); g[0][0]=7;g[0][1]=7;g[1][0]=W-7;g[1][1]=7;g[2][0]=7;g[2][1]=H-7;g[3][0]=W-7;g[3][1]=H-7; }
static int read_desc1(Ctx*c,const double*h,int tx,int ty,int k,float su,float sv,Desc*d){ int W=gridw(tx),H=gridw(ty); float v[72],mn=255,mx=0; float g0[2]={k&1?W-7:7,k&2?H-7:7},o0[2],a0[2],b0[2]; ap(h,g0[0],g0[1],o0);ap(h,g0[0]+(k&1?-10:10),g0[1],a0);ap(h,g0[0],g0[1]+(k&2?-5:5),b0); float ux=(a0[0]-o0[0])*.1f*su,uy=(a0[1]-o0[1])*.1f*su,vx=(b0[0]-o0[0])*.2f*sv,vy=(b0[1]-o0[1])*.2f*sv;
  for(int i=0;i<72;i++){ float u=FQ+(i%12)*2+1-7,w=(i/12)*2+1-7; v[i]=lum(&c->Y,o0[0]+ux*u+vx*w,o0[1]+uy*u+vy*w); mn=v[i]<mn?v[i]:mn;mx=v[i]>mx?v[i]:mx; } if(mx-mn<24)return 0;
  uint8_t b[72]; float t=(mn+mx)/2; for(int it=0;it<3;it++){float a=0,e=0;int na=0,ne=0;for(int i=0;i<72;i++)if(v[i]>t){a+=v[i];na++;}else{e+=v[i];ne++;} if(!na||!ne)break; t=(a/na+e/ne)/2;} for(int i=0;i<72;i++)b[i]=v[i]>t; if(!desc_parse(b,d))return 0; return d->tx==tx&&d->ty==ty&&d->corner==k; }
// lens distortion makes the scale at a corner differ from the average, so try a few local scales
static int read_desc(Ctx*c,const double*h,int tx,int ty,int k,Desc*d){ static const int8_t O[9]={0,-1,1,-2,2,-3,3,-4,4}; float s0=c->dsu>0?c->dsu:1,s1=c->dsv>0?c->dsv:1; for(int a=0;a<9;a++)for(int b=0;b<5;b++){float su=s0*(1+O[a]*.025f),sv=s1*(1+O[b]*.04f); if(read_desc1(c,h,tx,ty,k,su,sv,d)){c->dsu=su;c->dsv=sv;return 1;}} return 0; }
// Corner sets worth trying, best first. A stray pattern in the data can stand in for one corner while the others still read,
// so sets with fewer than four readable corners are only proposals: the caller picks the one whose alignment markers fit
#define NPROP 8
typedef struct { Desc d; float c[4][2]; int hit; } Prop;
static Prop PR[NPROP]; static int NPR;
static void propose(const Desc*d,const float cp[4][2],int hit){ int k=NPR; if(NPR==NPROP){ if(PR[NPROP-1].hit>=hit)return; k--; } else NPR++; for(;k>0&&PR[k-1].hit<hit;k--)PR[k]=PR[k-1]; PR[k].d=*d; PR[k].hit=hit; for(int i=0;i<4;i++){PR[k].c[i][0]=cp[i][0];PR[k].c[i][1]=cp[i][1];} }
static void take(Ctx*c,const Prop*p){ int same=c->d.sid==p->d.sid&&c->d.tx==p->d.tx&&c->d.ty==p->d.ty; c->d=p->d; if(!same)c->havepr=0; for(int i=0;i<4;i++){c->cor[i][0]=p->c[i][0];c->cor[i][1]=p->c[i][1];} }
static int acquire(Ctx*c){ c->dsu=c->dsv=0; NPR=0; static Cand cd[160]; thrmap(c,0,0,c->Y.W,c->Y.H); int n=scan(c,0,0,c->Y.W,c->Y.H,3,cd,160); c->stats[20]=n; if(n<4)return 0; { for(int i=0;i<n;i++)for(int j=i+1;j<n;j++)if(cd[j].n*cd[j].m>cd[i].n*cd[i].m){Cand t=cd[i];cd[i]=cd[j];cd[j]=t;} if(n>14)n=14; }
  static const int CY[4]={0,1,3,2};
  for(int a=0;a<n;a++)for(int b=a+1;b<n;b++)for(int e=b+1;e<n;e++)for(int f=e+1;f<n;f++){ int q[4]={a,b,e,f}; float lo=1e9,hi=0,mx=0,my=0; for(int i=0;i<4;i++){float m=cd[q[i]].m;lo=m<lo?m:lo;hi=m>hi?m:hi;mx+=cd[q[i]].x/4;my+=cd[q[i]].y/4;} if(hi>2.2f*lo)continue;
    // order around the centre
    int o[4]; { int up[4],u=0,dn[4],w=0; for(int i=0;i<4;i++)if(cd[q[i]].y<my)up[u++]=q[i];else dn[w++]=q[i]; float an[4]; for(int i=0;i<4;i++){float dx=cd[q[i]].x-mx,dy=cd[q[i]].y-my; float s=fabs1(dx)+fabs1(dy)+1e-6f; an[i]=dy>=0?(dx>=0?dy/s:2-dy/s):(dx<0?2-dy/s:4+dy/s); } for(int i=0;i<4;i++)o[i]=q[i]; for(int i=0;i<4;i++)for(int j=i+1;j<4;j++)if(an[j]<an[i]){float t=an[i];an[i]=an[j];an[j]=t;int z=o[i];o[i]=o[j];o[j]=z;} }
    float sl[4]; int ok=1; for(int i=0;i<4;i++){Cand*p=&cd[o[i]],*r=&cd[o[(i+1)&3]];sl[i]=FSQRT((p->x-r->x)*(p->x-r->x)+(p->y-r->y)*(p->y-r->y)); if(sl[i]<hi*20)ok=0;} if(!ok||sl[0]>1.8f*sl[2]||sl[2]>1.8f*sl[0]||sl[1]>1.8f*sl[3]||sl[3]>1.8f*sl[1])continue;
    float sc[4]; for(int i=0;i<4&&ok;i++){ Cand*p=&cd[o[i]],*r=&cd[o[(i+1)&3]]; float dx=(r->x-p->x)/sl[i],dy=(r->y-p->y)/sl[i],t0[3],t1[3],t2[3],t3[3]; float th=thrat(c,p->x,p->y),tk=thrat(c,r->x,r->y); if(!ray(c,p->x,p->y,dx,dy,hi*7,th,t0)||!ray(c,p->x,p->y,-dx,-dy,hi*7,th,t1)||!ray(c,r->x,r->y,dx,dy,hi*7,tk,t2)||!ray(c,r->x,r->y,-dx,-dy,hi*7,tk,t3)){ok=0;break;} sc[i]=(t0[2]+t1[2]+t2[2]+t3[2])/28; } if(!ok)continue;
    float e0=(sl[0]/sc[0]+sl[2]/sc[2])/2+14,e1=(sl[1]/sc[1]+sl[3]/sc[3])/2+14; // cells along sides 0/2 and 1/3
    for(int mir=0;mir<2;mir++)for(int rot=0;rot<4;rot++){ float ew=(rot&1)?e1:e0,eh=(rot&1)?e0:e1; int as[4]; for(int i=0;i<4;i++){int idx=mir?(rot+4-i)&3:(rot+i)&3; as[CY[i]]=o[idx];} if(mir){ew=(rot&1)?e0:e1;eh=(rot&1)?e1:e0;}
      int t0=(int)((ew-MK)/TP+.5f),t1=(int)((eh-MK)/TP+.5f); int rx=1+t0/10,ry=1+t1/10; float cp[4][2]; for(int i=0;i<4;i++){cp[i][0]=cd[as[i]].x;cp[i][1]=cd[as[i]].y;}
      for(int tx=t0-rx;tx<=t0+rx;tx++)for(int ty=t1-ry;ty<=t1+ry;ty++){ if(tx<2||ty<2||tx>MAXTX||ty>MAXTY)continue; float g[4][2]; double h[9]; gridpts(tx,ty,g); if(!homog(g,cp,h))continue; Desc d,dd; int hit=0; c->dsu=c->dsv=0; for(int k=0;k<4;k++){ if(read_desc(c,h,tx,ty,k,&dd)&&(!hit||(dd.sid==d.sid&&dd.rate==d.rate&&dd.planes==d.planes))){hit++;d=dd;} else if(k-hit>=2&&hit<2)break; } if(hit>=2){ propose(&d,cp,hit); if(hit==4)return 1; } } }
  }
  // two readable corners are enough when nothing better turned up, one is not
  return NPR>0; }
static int track(Ctx*c){ int W=gridw(c->d.tx); float dx=c->cor[1][0]-c->cor[0][0],dy=c->cor[1][1]-c->cor[0][1]; float px=FSQRT(dx*dx+dy*dy)/(W-14); int R=(int)(px*26); int got=0; float nc[4][2]; int ok[4]={0}; float mvx=0,mvy=0;
  for(int k=0;k<4;k++){ int x=(int)c->cor[k][0],y=(int)c->cor[k][1]; int x0=x-R<0?0:x-R,y0=y-R<0?0:y-R,x1=x+R>c->Y.W?c->Y.W:x+R,y1=y+R>c->Y.H?c->Y.H:y+R; if(x1-x0<20||y1-y0<20)continue; thrmap(c,x0,y0,x1,y1); Cand cd[8]; int n=scan(c,x0,y0,x1,y1,2,cd,8); float best=1e9; for(int i=0;i<n;i++){ if(cd[i].m<px*1.2f||cd[i].m>px*3.2f)continue; float a=cd[i].x-c->cor[k][0],b=cd[i].y-c->cor[k][1],q=a*a+b*b; if(q<best){best=q;nc[k][0]=cd[i].x;nc[k][1]=cd[i].y;ok[k]=1;} } if(ok[k]){got++;mvx+=nc[k][0]-c->cor[k][0];mvy+=nc[k][1]-c->cor[k][1];} }
  if(got<3)return 0; if(got==3){ mvx/=3;mvy/=3; for(int k=0;k<4;k++)if(!ok[k]){nc[k][0]=c->cor[k][0]+mvx;nc[k][1]=c->cor[k][1]+mvy;} }
  float g[4][2]; double h[9]; gridpts(c->d.tx,c->d.ty,g); if(!homog(g,nc,h))return 0; Desc d; int hit=0; for(int k=0;k<4&&!hit;k++)if(ok[k]&&read_desc(c,h,c->d.tx,c->d.ty,k,&d)){hit=1; c->d=d;} if(!hit)return 0; for(int k=0;k<4;k++){c->cor[k][0]=nc[k][0];c->cor[k][1]=nc[k][1];} return 1; }

// ---- alignment markers
static float mscore(const Img*I,float x,float y,const float J[4],float*w,float*b){ static const int8_t R[12][2]={{-3,-3},{-1,-3},{1,-3},{3,-3},{-3,-1},{3,-1},{-3,1},{3,1},{-3,3},{-1,3},{1,3},{3,3}}; static const int8_t C[4][2]={{-1,-1},{1,-1},{-1,1},{1,1}}; float s=0,t=0; for(int i=0;i<12;i++){float a=R[i][0]*.5f,e=R[i][1]*.5f;s+=lum(I,x+J[0]*a+J[1]*e,y+J[2]*a+J[3]*e);} for(int i=0;i<4;i++){float a=C[i][0]*.5f,e=C[i][1]*.5f;t+=lum(I,x+J[0]*a+J[1]*e,y+J[2]*a+J[3]*e);} *w=s/12;*b=t/4; return *w-*b; }
static int locate(Ctx*c,const double*h,float px){ int tx=c->d.tx,ty=c->d.ty,n1=tx+1,n2=ty+1; int tot=n1*n2,done=0; static float rx[(MAXTX+1)*(MAXTY+1)],ry[(MAXTX+1)*(MAXTY+1)]; static uint8_t st[(MAXTX+1)*(MAXTY+1)]; __builtin_memset(st,0,tot); int maxd=(tx+ty)/2+2; int bad=0; float csum=0;
  for(int dd=0;dd<=maxd+n1+n2;dd++)for(int j=0;j<n2;j++)for(int i=0;i<n1;i++){ int ai=i<tx-i?i:tx-i,bj=j<ty-j?j:ty-j; if(ai+bj!=dd)continue; int q=j*n1+i; float bx=i*TP+2,by=j*TP+2; 
    if(dd==0){rx[q]=ry[q]=0;st[q]=2;c->mok[q]=0;done++;continue;}
    float px0=0,py0=0,wt=0; for(int v=-1;v<=1;v++)for(int u=-1;u<=1;u++){int ii=i+u,jj=j+v;if((!u&&!v)||ii<0||jj<0||ii>=n1||jj>=n2)continue;int r=jj*n1+ii;if(!st[r])continue;float g=(u&&v)?.5f:1; if(st[r]==1)g*=.3f; if(c->havepr){px0+=g*(rx[r]-c->prx[r]);py0+=g*(ry[r]-c->pry[r]);}else{px0+=g*rx[r];py0+=g*ry[r];}wt+=g;} if(wt>0){px0/=wt;py0/=wt;} if(c->havepr){px0+=c->prx[q];py0+=c->pry[q];}
    float p0[2],p1[2],p2[2]; ap(h,bx,by,p0);ap(h,bx+1,by,p1);ap(h,bx,by+1,p2); float J[4]={p1[0]-p0[0],p2[0]-p0[0],p1[1]-p0[1],p2[1]-p0[1]}; float X=p0[0]+px0,Yy=p0[1]+py0; float R=px*(c->havepr?.9f:1.3f); float best=-1e9,bxx=0,byy=0,w,b; float stp=px*.32f; int K=(int)(R/stp+.5f); 
    for(int v=-K;v<=K;v++)for(int u=-K;u<=K;u++){float s=mscore(&c->Y,X+u*stp,Yy+v*stp,J,&w,&b)-(u*u+v*v)*.15f; if(s>best){best=s;bxx=u*stp;byy=v*stp;}}
    // refine: centre of the dark square inside its light ring. Unlike the peak of the score it has no flat top on large, sharp cells
    for(int it=0;it<3;it++){ float s0=mscore(&c->Y,X+bxx,Yy+byy,J,&w,&b); if(s0<12)break; float floor_=w-.2f*s0,m=0,mu=0,mv=0; for(int v=-4;v<=4;v++)for(int u=-4;u<=4;u++){ float e=u*.39f,f=v*.39f; float k=floor_-lum(&c->Y,X+bxx+J[0]*e+J[1]*f,Yy+byy+J[2]*e+J[3]*f); if(k>0){ if(k>s0*.9f)k=s0*.9f; m+=k;mu+=k*e;mv+=k*f; } } if(m<s0)break; mu/=m;mv/=m; mu=clampf(mu,-.6f,.6f);mv=clampf(mv,-.6f,.6f); bxx+=J[0]*mu+J[1]*mv; byy+=J[2]*mu+J[3]*mv; if(mu*mu+mv*mv<4e-4f)break; }
    float s=mscore(&c->Y,X+bxx,Yy+byy,J,&w,&b); c->mw[q]=w;c->mb[q]=b; csum+=s; if(s>30){st[q]=2;rx[q]=px0+bxx;ry[q]=py0+byy;c->mok[q]=1;}else{st[q]=1;rx[q]=px0;ry[q]=py0;c->mok[q]=0;bad++;} done++; }
  c->stats[8]=bad; c->stats[9]=csum/tot; { float a=0,e=0;int m=0; for(int q=0;q<tot;q++)if(c->mok[q]){a+=c->mw[q];e+=c->mb[q];m++;} c->stats[11]=m?a/m:0; c->stats[29]=m?e/m:0; }
  // smooth: global cubic plus local remainder
  double co[2][10]={{0}}; for(int pass=0;pass<2;pass++){ double A[100]={0},b0[10]={0},b1[10]={0}; int n=0; for(int j=0;j<n2;j++)for(int i=0;i<n1;i++){int q=j*n1+i;if(!c->mok[q]&&st[q]!=2)continue;double u=2.*i/tx-1,v=2.*j/ty-1,f[10]={1,u,v,u*u,u*v,v*v,u*u*u,u*u*v,u*v*v,v*v*v}; if(pass){double ex=rx[q],ey=ry[q];for(int k=0;k<10;k++){ex-=co[0][k]*f[k];ey-=co[1][k]*f[k];} if(ex*ex+ey*ey>.25*px*px)continue;} n++; for(int k=0;k<10;k++){for(int l=0;l<10;l++)A[k*10+l]+=f[k]*f[l];b0[k]+=f[k]*rx[q];b1[k]+=f[k]*ry[q];}}
    if(n<14){return n2*n1<14?0:0;} for(int k=0;k<10;k++)A[k*11]+=1e-3*n; double A2[100];__builtin_memcpy(A2,A,sizeof A); if(!solve(A,b0,10)||!solve(A2,b1,10))return 0; for(int k=0;k<10;k++){co[0][k]=b0[k];co[1][k]=b1[k];} }
  static float ex[(MAXTX+1)*(MAXTY+1)],ey[(MAXTX+1)*(MAXTY+1)]; double sq=0;int ns=0; for(int j=0;j<n2;j++)for(int i=0;i<n1;i++){int q=j*n1+i;double u=2.*i/tx-1,v=2.*j/ty-1,f[10]={1,u,v,u*u,u*v,v*v,u*u*u,u*u*v,u*v*v,v*v*v},a=0,b=0;for(int k=0;k<10;k++){a+=co[0][k]*f[k];b+=co[1][k]*f[k];} ex[q]=rx[q]-a;ey[q]=ry[q]-b; if(!c->mok[q]||fabs1(ex[q])>px||fabs1(ey[q])>px){ex[q]=ey[q]=0;}else{sq+=ex[q]*ex[q]+ey[q]*ey[q];ns++;} c->mx[q]=a;c->my[q]=b;}
  c->stats[10]=ns?FSQRT((float)(sq/ns)):0;
  for(int j=0;j<n2;j++)for(int i=0;i<n1;i++){float a=0,b=0,w=0;for(int v=-1;v<=1;v++)for(int u=-1;u<=1;u++){int ii=i+u,jj=j+v;if(ii<0||jj<0||ii>=n1||jj>=n2)continue;float g=(u?1:2)*(v?1:2);a+=g*ex[jj*n1+ii];b+=g*ey[jj*n1+ii];w+=g;}int q=j*n1+i;float o=c->mok[q]&&fabs1(ex[q]-a/w)<.35f*px&&fabs1(ey[q]-b/w)<.35f*px?.75f:0;c->mx[q]+=a/w+o*(ex[q]-a/w);c->my[q]+=b/w+o*(ey[q]-b/w);c->prx[q]=c->mx[q];c->pry[q]=c->my[q];}
  // white / black level maps: quadratic fit
  for(int which=0;which<2;which++){ float*M=which?c->mb:c->mw; double A[36]={0},b[6]={0}; int n=0; for(int j=0;j<n2;j++)for(int i=0;i<n1;i++){int q=j*n1+i;if(!c->mok[q])continue;double u=2.*i/tx-1,v=2.*j/ty-1,f[6]={1,u,v,u*u,u*v,v*v};n++;for(int k=0;k<6;k++){for(int l=0;l<6;l++)A[k*6+l]+=f[k]*f[l];b[k]+=f[k]*M[q];}} if(n<8)return 0; for(int k=0;k<6;k++)A[k*7]+=1e-3*n; if(!solve(A,b,6))return 0; for(int j=0;j<n2;j++)for(int i=0;i<n1;i++){double u=2.*i/tx-1,v=2.*j/ty-1;M[j*n1+i]=b[0]+b[1]*u+b[2]*v+b[3]*u*u+b[4]*u*v+b[5]*v*v;} }
  c->havepr=1; return bad*3<tot*2; }

// ---- sampling
static void sample(Ctx*c,const double*h,float px){ int GW=c->GW,GH=c->GH,S=GW+2,n1=c->d.tx+1; int multi=px>3.3f; float off=multi?.22f:0; const Img*I=&c->Y; int cw=(I->W+1)>>1,ch=(I->H+1)>>1;
  #define PS 10
  for(int by=0;by<=(GH-1)/PS;by++)for(int bx=0;bx<=(GW-1)/PS;bx++){ float P[4][4]; // corner x,y,black,gain
    for(int k=0;k<4;k++){ float gx=(bx+(k&1))*PS,gy=(by+(k>>1))*PS; float o[2]; ap(h,gx,gy,o); float u=(gx-2)/TP,v=(gy-2)/TP; int i=(int)clampf(u,0,c->d.tx-1),j=(int)clampf(v,0,c->d.ty-1); float a=u-i,b=v-j; int q=j*n1+i; 
      #define LI(M) ((1-b)*((1-a)*M[q]+a*M[q+1])+b*((1-a)*M[q+n1]+a*M[q+n1+1]))
      P[k][0]=o[0]+LI(c->mx);P[k][1]=o[1]+LI(c->my);float w=LI(c->mw),bl=LI(c->mb);P[k][2]=bl;P[k][3]=2/(w-bl>12?w-bl:12); }
    int x0=bx*PS,y0=by*PS,x1=x0+PS,y1=y0+PS; int xs=bx?x0:-1,ys=by?y0:-1; if(x1>GW-1)x1=GW+1;if(y1>GH-1)y1=GH+1; const float Q=1.f/PS;
    float ax=(P[1][0]-P[0][0])*Q*off,ay=(P[1][1]-P[0][1])*Q*off,cx=(P[2][0]-P[0][0])*Q*off,cy=(P[2][1]-P[0][1])*Q*off;
    for(int y=ys;y<y1;y++){ float b=(y+.5f-y0)*Q; float L[4],D[4]; for(int k=0;k<4;k++){float l=P[0][k]+b*(P[2][k]-P[0][k]),r=P[1][k]+b*(P[3][k]-P[1][k]);D[k]=(r-l)*Q;L[k]=l+(xs+.5f-x0)*D[k];} int idx=(y+1)*S+xs+1;
      for(int x=xs;x<x1;x++,idx++){ float X=L[0],Yy=L[1]; float v; if(multi)v=.25f*(lum(I,X+ax+cx,Yy+ay+cy)+lum(I,X-ax+cx,Yy-ay+cy)+lum(I,X+ax-cx,Yy+ay-cy)+lum(I,X-ax-cx,Yy-ay-cy)); else v=lum(I,X,Yy);
        c->SY[idx]=(v-L[2])*L[3]-1; float U=X*.5f,Vv=Yy*.5f; c->SU[idx]=(bil(c->U,c->CS,cw,ch,c->CPX,U,Vv)-128)*L[3]; c->SV[idx]=(bil(c->V,c->CS,cw,ch,c->CPX,U,Vv)-128)*L[3]; L[0]+=D[0];L[1]+=D[1];L[2]+=D[2];L[3]+=D[3]; } } } }

// ---- learning and applying the per-plane filters
static inline void feat(const Ctx*c,int st,int i,float*f){ int S=c->GW+2; const float*y=c->SY+i,*u=c->SU+i,*v=c->SV+i; f[0]=y[-S-1];f[1]=y[-S];f[2]=y[-S+1];f[3]=y[-1];f[4]=y[0];f[5]=y[1];f[6]=y[S-1];f[7]=y[S];f[8]=y[S+1]; f[9]=u[0];f[10]=u[-S];f[11]=u[-1];f[12]=u[1];f[13]=u[S]; f[14]=v[0];f[15]=v[-S];f[16]=v[-1];f[17]=v[1];f[18]=v[S]; f[19]=1; if(!st)return;
  const float*g=c->BG+i; f[20]=g[-S-1];f[21]=g[-S];f[22]=g[-S+1];f[23]=g[-1];f[24]=g[0];f[25]=g[1];f[26]=g[S-1];f[27]=g[S];f[28]=g[S+1]; f[29]=g[0]*y[0];f[30]=g[0]*u[0];f[31]=g[0]*v[0]; if(st==1)return;
  const float*r=c->BR+i; f[32]=r[-S-1];f[33]=r[-S];f[34]=r[-S+1];f[35]=r[-1];f[36]=r[0];f[37]=r[1];f[38]=r[S-1];f[39]=r[S];f[40]=r[S+1]; float gr=g[0]*r[0]; f[41]=gr;f[42]=r[0]*y[0];f[43]=r[0]*u[0];f[44]=r[0]*v[0];f[45]=gr*y[0];f[46]=gr*u[0];f[47]=gr*v[0]; }
typedef struct { float a[NF][NF],b[NF]; int n; } Acc;
static void acc_add(Acc*A,const float*f,int n,float t){ int m=(n+3)&~3; for(int i=0;i<n;i++){ F4 k={f[i],f[i],f[i],f[i]}; float*r=A->a[i]; for(int j=i&~3;j<m;j+=4)*(F4*)(r+j)+=k**(const F4*)(f+j); A->b[i]+=f[i]*t; } A->n++; }
static void acc_merge(Ctx*c,int st,const Acc*A,double keep){ int n=NFEAT[st]; for(int i=0;i<n;i++){for(int j=i;j<n;j++)c->A[st][i][j]=c->A[st][i][j]*keep+A->a[i][j];c->B[st][i]=c->B[st][i]*keep+A->b[i];} c->N[st]=c->N[st]*keep+A->n; }
static void fit(Ctx*c,int st){ int n=NFEAT[st]; if(c->N[st]<n*3)return; static double A[NF*NF],b[NF]; double tr=0; for(int i=0;i<n;i++)tr+=c->A[st][i][i]; tr/=n; for(int i=0;i<n;i++){for(int j=i;j<n;j++)A[i*n+j]=A[j*n+i]=c->A[st][i][j];A[i*n+i]+=2e-3*tr;b[i]=c->B[st][i];} if(!solve(A,b,n))return; double e=0; for(int i=0;i<n;i++){c->w[st][i]=b[i];e+=b[i]*c->B[st][i];} e=1-e/c->N[st]; c->mse[st]=e<.003?.003:e>1?1:e; }
static inline F4 ld(const float*p){return *(const F4*)p;}
static void apply(const Ctx*c,int st,int i0,int n,float*z){ // n multiple of 4
  int S=c->GW+2; const float*w=c->w[st]; 
  #define W(k) ((F4){w[k],w[k],w[k],w[k]})
  for(int k=0;k<n;k+=4){ const float*y=c->SY+i0+k,*u=c->SU+i0+k,*v=c->SV+i0+k; F4 y0=ld(y),u0=ld(u),v0=ld(v);
    F4 a=W(19)+W(0)*ld(y-S-1)+W(1)*ld(y-S)+W(2)*ld(y-S+1)+W(3)*ld(y-1)+W(4)*y0+W(5)*ld(y+1)+W(6)*ld(y+S-1)+W(7)*ld(y+S)+W(8)*ld(y+S+1);
    a+=W(9)*u0+W(10)*ld(u-S)+W(11)*ld(u-1)+W(12)*ld(u+1)+W(13)*ld(u+S)+W(14)*v0+W(15)*ld(v-S)+W(16)*ld(v-1)+W(17)*ld(v+1)+W(18)*ld(v+S);
    if(st){ const float*g=c->BG+i0+k; F4 g0=ld(g); a+=W(20)*ld(g-S-1)+W(21)*ld(g-S)+W(22)*ld(g-S+1)+W(23)*ld(g-1)+W(24)*g0+W(25)*ld(g+1)+W(26)*ld(g+S-1)+W(27)*ld(g+S)+W(28)*ld(g+S+1); a+=g0*(W(29)*y0+W(30)*u0+W(31)*v0);
      if(st==2){ const float*r=c->BR+i0+k; F4 r0=ld(r),gr=g0*r0; a+=W(32)*ld(r-S-1)+W(33)*ld(r-S)+W(34)*ld(r-S+1)+W(35)*ld(r-1)+W(36)*r0+W(37)*ld(r+1)+W(38)*ld(r+S-1)+W(39)*ld(r+S)+W(40)*ld(r+S+1); a+=r0*(W(42)*y0+W(43)*u0+W(44)*v0)+gr*(W(41)+W(45)*y0+W(46)*u0+W(47)*v0); } }
    *(F4*)(z+k)=a; } }
static inline int seen(Ctx*c,uint32_t p){return c->recent[p&65535]==p+1;}
// one tile, one plane. Returns 1 decoded, 0 failed, 2 already known
static int tile(Ctx*c,int st,int i,int j,uint32_t expect,uint32_t*pno,int maxit){ int S=c->GW+2; int base=(j*TP+1)*S+i*TP+1; float zz[TP*TP]; for(int y=0;y<TP;y++)apply(c,st,base+y*S,TP,zz+y*TP);
  float*bp=st==0?c->BG:st==1?c->BR:0; int known=st&&expect&&seen(c,expect-1);
  const uint8_t*sc=SCR[(i*5+j*3)&15][st]; int8_t L[NBITS] __attribute__((aligned(16))); int ok=0; const Code*cd=&CODES[c->d.rate];
  if(!known){ float g=2/(c->mse[st])*1.6f; if(g>90)g=90; for(int b=0;b<NBITS;b++){ int q=PERM[b]; float v=zz[TCY[q]*TP+TCX[q]]*g; v=v>70?70:v<-70?-70:v; int l=(int)v; L[b]=sc[b]?l:-l; }
    if(ldpc_decode(cd,L,maxit)){ int kb=NB-cd->mb,nb=kb*6; uint8_t by[200]; for(int k=0;k<nb;k++){int v=0;for(int b=0;b<8;b++)v|=(L[k*8+b]<0)<<b;by[k]=v;} uint32_t crc=crc32((uint32_t)c->d.sid<<8|(uint32_t)st,by,nb-4); uint32_t got=by[nb-4]|by[nb-3]<<8|by[nb-2]<<16|(uint32_t)by[nb-1]<<24; if(crc==got){ ok=1; uint32_t p=by[0]|by[1]<<8|by[2]<<16|(uint32_t)by[3]<<24; *pno=p; if(!seen(c,p)){c->recent[p&65535]=p+1; __builtin_memcpy(c->out+c->nout*(nb-4),by,nb-4); c->nout++;} } } }
  if(bp){ if(ok)for(int b=0;b<NBITS;b++){int q=PERM[b];bp[base+TCY[q]*S+TCX[q]]=((L[b]<0)^sc[b])?1.f:-1.f;} else for(int q=0;q<TCELLS;q++){float v=zz[TCY[q]*TP+TCX[q]]*1.6f;bp[base+TCY[q]*S+TCX[q]]=clampf(v,-1,1);} }
  if(ok&&st==2)c->tst[j*c->d.tx+i]|=16; 
  return ok?1:known?2:0; }
static void train_tile(Ctx*c,Acc*A,int st,int i,int j,const int8_t*bits,int sub){ int S=c->GW+2,base=(j*TP+1)*S+i*TP+1,n=NFEAT[st]; float f[NF]; for(int q=sub&1;q<TCELLS;q+=2){int o=base+TCY[q]*S+TCX[q];feat(c,st,o,f);acc_add(A,f,n,bits[q]);} }

static void structure(Ctx*c){ int key=c->d.tx|c->d.ty<<8|c->d.planes<<16|c->d.rate<<20; uint32_t sk=(uint32_t)key*31+c->d.sid*65537u+c->d.fps*977u; if(c->ST&&c->ST_key==(int)sk)return; int GW=gridw(c->d.tx),GH=gridw(c->d.ty); int n=(GW+2)*(GH+2)+8; if(n>c->cap){c->cap=n; c->SY=ll_alloc(n*4);c->SU=ll_alloc(n*4);c->SV=ll_alloc(n*4);c->BG=ll_alloc(n*4);c->BR=ll_alloc(n*4);c->ST=ll_alloc(n);} c->GW=GW;c->GH=GH;c->ST_key=sk; Desc d=c->d; for(int k=0;k<4;k++){d.corner=k;desc_bits(&d,c->db[k]);}
  int S=GW+2; for(int i=0;i<(GW+2)*(GH+2);i++)c->ST[i]=7; for(int y=0;y<GH;y++)for(int x=0;x<GW;x++)c->ST[(y+1)*S+x+1]=struct_cell(x,y,&d,(const uint8_t(*)[72])c->db); }

EXPORT void* ll_new(void){ ll_tables(); Ctx*c=ll_alloc(sizeof(Ctx)); __builtin_memset(c,0,sizeof(Ctx)); c->out=ll_alloc(MAXTX*MAXTY*3*172); return c; }
EXPORT float* ll_stats(Ctx*c){return c->stats;} EXPORT uint8_t* ll_out(Ctx*c){return c->out;} EXPORT uint8_t* ll_tiles(Ctx*c){return c->tst;}
static float cellpx(const Ctx*c){ int GW=gridw(c->d.tx),GH=gridw(c->d.ty); float dx=c->cor[1][0]-c->cor[0][0],dy=c->cor[1][1]-c->cor[0][1],ex=c->cor[2][0]-c->cor[0][0],ey=c->cor[2][1]-c->cor[0][1]; return (FSQRT(dx*dx+dy*dy)/(GW-14)+FSQRT(ex*ex+ey*ey)/(GH-14))/2; }
static void choose(Ctx*c){ int b=0; if(NPR>1&&PR[0].hit<4){ float top=-1; for(int i=0;i<NPR;i++){ c->havepr=0; take(c,&PR[i]); float g[4][2]; double h[9]; gridpts(c->d.tx,c->d.ty,g); if(!homog(g,c->cor,h))continue; if(!locate(c,h,cellpx(c)))continue; float q=c->stats[9]*(1-c->stats[8]/((c->d.tx+1)*(c->d.ty+1))); if(q>top){top=q;b=i;} } c->havepr=0; } take(c,&PR[b]); }
// Y plane + chroma. cpx=1: planar, cpx=2: interleaved. Returns number of new packets, or -1 no code, -2 geometry
EXPORT int ll_decode(Ctx*c,const uint8_t*Y,int ys,const uint8_t*U,const uint8_t*V,int cs,int cpx,int W,int H,int skipknown){
  c->Y.p=Y;c->Y.S=ys;c->Y.W=W;c->Y.H=H;c->U=U;c->V=V;c->CS=cs;c->CPX=cpx;c->nout=0; float*s=c->stats; for(int i=0;i<32;i++)s[i]=0; int sid=c->d.sid,rt=c->d.rate;
  int ok=0,trk=0; if(c->locked)ok=trk=track(c); again: if(!ok){ ok=acquire(c); if(ok)choose(c); } if(!ok){ if(++c->lost>8)c->locked=0; return -1; }
  if(!c->locked||c->lost>20){c->young=0;} c->locked=1;c->lost=0; if(c->d.sid!=sid||c->d.rate!=rt){ for(int i=0;i<65536;i++)c->recent[i]=0; }
  structure(c); int tx=c->d.tx,ty=c->d.ty,GW=c->GW,GH=c->GH,S=GW+2; float g[4][2]; double h[9]; gridpts(tx,ty,g); homog(g,c->cor,h); float px=cellpx(c);
  s[0]=px;s[1]=tx;s[2]=ty;s[3]=c->d.planes;s[4]=c->d.rate;s[5]=c->d.sid;s[6]=c->d.fps;s[7]=payload_len(c->d.rate)+4; for(int k=0;k<4;k++){s[12+2*k]=c->cor[k][0];s[13+2*k]=c->cor[k][1];}
  int hp0=c->havepr; if(!locate(c,h,px)){ c->havepr=0; if(!hp0||!locate(c,h,px)){ c->havepr=0; if(trk){trk=ok=0; goto again;} c->locked=0; return -2; } }
  sample(c,h,px);
  // known structure cells feed the cancellation stages and the training
  int np=c->d.planes,N=(GW+2)*(GH+2); for(int i=0;i<N;i++){int k=c->ST[i]; if(k<0){c->BG[i]=c->BR[i]=0;}else{c->BG[i]=(k&1)?1:-1;c->BR[i]=(k&2)?1:-1;}}
  static Acc AC; static uint8_t dn[3][MAXTX*MAXTY]; static uint32_t pn[MAXTX*MAXTY]; __builtin_memset(dn,0,sizeof dn); __builtin_memset(c->tst,0,tx*ty); int total=0,cnt[3]={0};
  double keep=c->young?.75:0; float f[NF];
  for(int st=0;st<np;st++){ int nf=NFEAT[st]; __builtin_memset(&AC,0,sizeof AC);
    for(int cy=0;cy<2;cy++)for(int cx=0;cx<2;cx++){ int x0=cx?GW-TP-2:2,x1=cx?GW-2:TP-2,y0=cy?GH-TP-2:2,y1=cy?GH-2:TP-2; for(int y=y0;y<y1;y++)for(int x=x0;x<x1;x++){ int i=(y+1)*S+x+1; int u=cx?GW-1-x:x,v=cy?GH-1-y:y; if(u<FQ+1&&v<FQ+1)continue; if(u>=FQ-1&&v<13)continue; int all=1; for(int b=-1;b<=1&&all;b++)for(int a=-1;a<=1;a++)if(c->ST[i+b*S+a]<0){all=0;break;} if(!all)continue; feat(c,st,i,f); acc_add(&AC,f,nf,(c->ST[i]>>st)&1?1:-1); } }
    acc_merge(c,st,&AC,keep); fit(c,st);
    int maxit=c->young?12:15; int passes=c->young<6?2:1; total=0;
    for(int pass=0;pass<passes;pass++){ int newok=0;
      for(int j=0;j<ty;j++)for(int i=0;i<tx;i++){ int q=j*tx+i; if(is_corner(i,j,tx,ty))continue; if(!pass)total++; if(dn[st][q])continue; if(st&&!dn[st-1][q]){ if(st==1&&!pass){/* red unknown: leave at 0 */} continue; } uint32_t p=0; int r=tile(c,st,i,j,st&&skipknown?pn[q]+st+1:0,&p,maxit); if(r){dn[st][q]=r; cnt[st]++; newok+=r==1; if(st==0&&r==1)pn[q]=p; c->tst[q]=(c->tst[q]&~3)|(st+1);} }
      // decision-directed learning from a few decoded tiles
      if(newok){ __builtin_memset(&AC,0,sizeof AC); int want=c->young<6?6:2,stepq=tx*ty/want+1; for(int k=0;k<want;k++){ int st0=(k*stepq+(int)c->young*7)%(tx*ty); for(int t=0;t<tx*ty;t++){int q=(st0+t)%(tx*ty); if(dn[st][q]!=1||dn[st][q]==9)continue; int i=q%tx,j=q/tx; int8_t bits[TCELLS]; int base=(j*TP+1)*S+i*TP+1; 
              if(st<2){float*bp=st?c->BR:c->BG;for(int e=0;e<TCELLS;e++)bits[e]=bp[base+TCY[e]*S+TCX[e]]>0?1:-1;}
              else { /* blue: rebuild from the decision sign, tile decoded so errors are few */ float zz[TP*TP]; for(int y=0;y<TP;y++)apply(c,2,base+y*S,TP,zz+y*TP); for(int e=0;e<TCELLS;e++)bits[e]=zz[TCY[e]*TP+TCX[e]]>0?1:-1; }
              train_tile(c,&AC,st,i,j,bits,(int)c->young+k); break; } }
        acc_merge(c,st,&AC,1); fit(c,st); } else break; }
    s[22+st]=cnt[st]; s[25+st]=c->mse[st]; }
  s[21]=total; if(c->young<1000)c->young++; if(cnt[0]==0&&c->young>3){c->young=0;c->havepr=0;c->locked=0;}
  return c->nout; }

// fallback for browsers that only hand out RGB pixels: order 0 = RGBA, 1 = BGRA. out holds W*H*3/2 bytes (I420)
EXPORT void ll_rgb2yuv(const uint8_t*p,int stride,int W,int H,int order,uint8_t*out){ int r=order?2:0,b=order?0:2; uint8_t*U=out+(long)W*H,*V=U+(long)((W+1)>>1)*((H+1)>>1); int cw=(W+1)>>1;
  for(int y=0;y<H;y++){const uint8_t*q=p+(long)y*stride;uint8_t*o=out+(long)y*W;for(int x=0;x<W;x++,q+=4)o[x]=(77*q[r]+150*q[1]+29*q[b]+128)>>8;}
  for(int y=0;y<(H+1)>>1;y++){int y1=2*y+1<H?2*y+1:2*y;const uint8_t*a=p+(long)2*y*stride,*d=p+(long)y1*stride;for(int x=0;x<cw;x++){int i=8*x,j=2*x+1<W?i+4:i;int R=a[i+r]+a[j+r]+d[i+r]+d[j+r],G=a[i+1]+a[j+1]+d[i+1]+d[j+1],B=a[i+b]+a[j+b]+d[i+b]+d[j+b];int u=((-43*R-85*G+128*B)>>10)+128,v=((128*R-107*G-21*B)>>10)+128;U[y*cw+x]=u<0?0:u>255?255:u;V[y*cw+x]=v<0?0:v>255?255:v;}} }
