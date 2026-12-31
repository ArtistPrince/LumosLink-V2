// Screen -> camera channel simulator (test bench only; synthetic images, no real camera)
#include <math.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <omp.h>
typedef struct {
  int W,H,os; int SW,SH; int nframes; int f0;
  double Hm[9];            // output camera px (undistorted) -> screen px
  double k1;               // radial distortion
  double t0,readout,expo,txfps,scan,tau;
  double blur,bloom,bloom_s,ewhite,readn;
  double wb[3],cross[9],ambient,vign,sharpen;
  double vx,vy;            // hand motion px/s
  int subpix,seed;
  double gamma_s;          // tone S-curve strength
  double cblur;            // extra chroma smoothing by the phone's image pipeline, px
} P;
static float lin[256]; static int init=0;
static void ini(){ if(init)return; for(int i=0;i<256;i++){double c=i/255.; lin[i]=c<=0.04045?c/12.92:pow((c+0.055)/1.055,2.4);} init=1; }
static inline uint64_t rs(uint64_t*s){ uint64_t x=*s; x^=x<<13; x^=x>>7; x^=x<<17; return *s=x; }
static inline float u01(uint64_t*s){ return (rs(s)>>40)*(1.f/16777216.f); }
static inline float gs(uint64_t*s){ float a=0; for(int i=0;i<6;i++)a+=u01(s); return (a-3.f)*1.41421356f; }
static void blurp(float*p,int W,int H,double sg){
  if(sg<0.05)return; int r=(int)ceil(sg*3); float*k=malloc(sizeof(float)*(2*r+1)); double s=0;
  for(int i=-r;i<=r;i++){k[i+r]=exp(-i*i/(2*sg*sg));s+=k[i+r];} for(int i=0;i<=2*r;i++)k[i]/=s;
  float*t=malloc(sizeof(float)*W*(size_t)H);
  #pragma omp parallel for
  for(int y=0;y<H;y++){ float*a=p+(size_t)y*W,*b=t+(size_t)y*W;
    for(int x=0;x<W;x++){ if(x>=r&&x<W-r){float v=0;for(int i=-r;i<=r;i++)v+=a[x+i]*k[i+r];b[x]=v;} else {float v=0;for(int i=-r;i<=r;i++){int xx=x+i;xx=xx<0?0:xx>=W?W-1:xx;v+=a[xx]*k[i+r];}b[x]=v;} } }
  #pragma omp parallel for
  for(int y=0;y<H;y++){ float*b=p+(size_t)y*W; memset(b,0,sizeof(float)*W);
    for(int i=-r;i<=r;i++){int yy=y+i;yy=yy<0?0:yy>=H?H-1:yy; float*a=t+(size_t)yy*W; float kk=k[i+r]; for(int x=0;x<W;x++)b[x]+=a[x]*kk;} }
  free(t);free(k);
}
void sim(const P*q,const uint8_t*frames,uint8_t*out){
  ini(); int os=q->os, W=q->W*os,H=q->H*os; size_t N=(size_t)W*H; float*pl[3]; for(int c=0;c<3;c++)pl[c]=malloc(N*4);
  int ss= os==1?3:2; double F=(q->W>q->H?q->W:q->H)/2.0; const double*h=q->Hm; size_t FS=(size_t)q->SW*q->SH*3;
  double Tf=1.0/q->txfps;
  #pragma omp parallel for schedule(dynamic,16)
  for(int y=0;y<H;y++){
    double ta=q->t0+q->readout*y/H, tb=ta+q->expo;
    double mx=q->vx*(q->readout*y/H), my=q->vy*(q->readout*y/H);
    int lastsy=-1; float wt[4]; int fi[4]; int nw=0;
    for(int x=0;x<W;x++){
      float a[3]={0,0,0};
      for(int j=0;j<ss;j++)for(int i=0;i<ss;i++){
        double ux=(x+(i+.5)/ss)/os+mx, uy=(y+(j+.5)/ss)/os+my;
        if(q->k1!=0){double nx=(ux-q->W/2.)/F,ny=(uy-q->H/2.)/F,rr=nx*nx+ny*ny,s=1./(1+q->k1*rr);ux=q->W/2.+nx*s*F;uy=q->H/2.+ny*s*F;}
        double d=h[6]*ux+h[7]*uy+h[8]; double sx=(h[0]*ux+h[1]*uy+h[2])/d, sy=(h[3]*ux+h[4]*uy+h[5])/d;
        if(sx<0||sy<0||sx>=q->SW||sy>=q->SH){a[0]+=.03f;a[1]+=.03f;a[2]+=.03f;continue;}
        int X=(int)sx,Y=(int)sy;
        if(Y!=lastsy){ lastsy=Y; nw=0;
          double off=q->scan*Y/q->SH; int k0=(int)floor((ta-off)/Tf)-1; int k1=(int)floor((tb-off)/Tf);
          double w[6]={0}; int n=k1-k0+1; if(n>6)n=6;
          for(int k=k0;k<k0+n;k++){ double s=k*Tf+off,e=s+Tf; double A=ta>s?ta:s,B=tb<e?tb:e; if(B<=A)continue;
            double fr=(B-A)/(tb-ta); double m; if(q->tau>1e-6){m=q->tau*(exp(-(A-s)/q->tau)-exp(-(B-s)/q->tau))/(tb-ta);} else m=0;
            w[k-k0]+=fr-m; if(k>k0)w[k-1-k0]+=m; else w[k-k0]+=m; }
          for(int i2=0;i2<n;i2++) if(w[i2]>0.002&&nw<4){fi[nw]=k0+i2-q->f0; if(fi[nw]<0)fi[nw]=0; if(fi[nw]>=q->nframes)fi[nw]=q->nframes-1; wt[nw++]=w[i2];}
        }
        size_t o=((size_t)Y*q->SW+X)*3;
        if(q->subpix){ int sp=(int)((sx-X)*3); for(int n=0;n<nw;n++) a[sp]+=3*wt[n]*lin[frames[fi[n]*FS+o+sp]]; }
        else for(int n=0;n<nw;n++){const uint8_t*f=frames+fi[n]*FS+o; a[0]+=wt[n]*lin[f[0]];a[1]+=wt[n]*lin[f[1]];a[2]+=wt[n]*lin[f[2]];}
      }
      size_t I=(size_t)y*W+x; double dx=(x-W/2.)/(W/2.),dy=(y-H/2.)/(H/2.); float v=(1-q->vign*(dx*dx+dy*dy)*.5)/(ss*ss);
      for(int c=0;c<3;c++)pl[c][I]=a[c]*v+q->ambient;
    }
  }
  for(int c=0;c<3;c++) blurp(pl[c],W,H,q->blur*os);
  if(q->bloom>0) for(int c=0;c<3;c++){ float*t=malloc(N*4); memcpy(t,pl[c],N*4); blurp(t,W,H,q->bloom_s*os); for(size_t i=0;i<N;i++)pl[c][i]=(1-q->bloom)*pl[c][i]+q->bloom*t[i]; free(t);}
  float*raw=malloc(N*4); double ew=q->ewhite/(os*os);
  #pragma omp parallel for
  for(int y=0;y<H;y++){ uint64_t s=0x9E3779B97F4A7C15ull*(uint64_t)(q->seed*7919+y+1); rs(&s);rs(&s);
    for(int x=0;x<W;x++){ size_t I=(size_t)y*W+x; int c=(y&1)?((x&1)?2:1):((x&1)?1:0);
      const double*m=q->cross+3*c; float v=m[0]*pl[0][I]+m[1]*pl[1][I]+m[2]*pl[2][I];
      double e=v*ew; e+=gs(&s)*sqrt(e>0?e:0)+gs(&s)*q->readn; raw[I]=e/ew; } }
  #define R(yy,xx) raw[(size_t)((yy)<0?-(yy):(yy)>=H?2*H-2-(yy):(yy))*W+((xx)<0?-(xx):(xx)>=W?2*W-2-(xx):(xx))]
  #pragma omp parallel for
  for(int y=0;y<H;y++)for(int x=0;x<W;x++){ size_t I=(size_t)y*W+x; float c0=R(y,x); float r,g,b;
    float cr=R(y-1,x)+R(y+1,x)+R(y,x-1)+R(y,x+1), far=R(y-2,x)+R(y+2,x)+R(y,x-2)+R(y,x+2), di=R(y-1,x-1)+R(y-1,x+1)+R(y+1,x-1)+R(y+1,x+1);
    if((x^y)&1){
      float hor=(4*(R(y,x-1)+R(y,x+1))+5*c0-(R(y,x-2)+R(y,x+2))-di+.5f*(R(y-2,x)+R(y+2,x)))/8; float ver=(4*(R(y-1,x)+R(y+1,x))+5*c0-(R(y-2,x)+R(y+2,x))-di+.5f*(R(y,x-2)+R(y,x+2)))/8;
      g=c0; if(!(y&1)){r=hor;b=ver;}else{r=ver;b=hor;} }
    else { g=(4*c0+2*cr-far)/8; float o=(6*c0+2*di-1.5f*far)/8; if(!(y&1)){r=c0;b=o;}else{b=c0;r=o;} }
    pl[0][I]=r;pl[1][I]=g;pl[2][I]=b; }
  double M[9]; {const double*a=q->cross;double d=a[0]*(a[4]*a[8]-a[5]*a[7])-a[1]*(a[3]*a[8]-a[5]*a[6])+a[2]*(a[3]*a[7]-a[4]*a[6]);
    M[0]=(a[4]*a[8]-a[5]*a[7])/d;M[1]=(a[2]*a[7]-a[1]*a[8])/d;M[2]=(a[1]*a[5]-a[2]*a[4])/d;M[3]=(a[5]*a[6]-a[3]*a[8])/d;M[4]=(a[0]*a[8]-a[2]*a[6])/d;M[5]=(a[2]*a[3]-a[0]*a[5])/d;M[6]=(a[3]*a[7]-a[4]*a[6])/d;M[7]=(a[1]*a[6]-a[0]*a[7])/d;M[8]=(a[0]*a[4]-a[1]*a[3])/d;
    for(int i=0;i<9;i++)M[i]=0.85*M[i]+0.15*(i%4==0); }
  int w=q->W,hh=q->H; size_t n=(size_t)w*hh; float*Yp=malloc(n*4),*Cb=malloc(n*4),*Cr=malloc(n*4);
  #pragma omp parallel for
  for(int y=0;y<hh;y++)for(int x=0;x<w;x++){ float a[3]={0,0,0}; for(int j=0;j<os;j++)for(int i=0;i<os;i++){size_t I=(size_t)(y*os+j)*W+x*os+i; for(int c=0;c<3;c++)a[c]+=pl[c][I];}
    float p[3]; for(int c=0;c<3;c++){ float v=(M[3*c]*a[0]+M[3*c+1]*a[1]+M[3*c+2]*a[2])/(os*os)*q->wb[c]; v=v<0?0:v>1?1:v; v=v<=.0031308f?12.92f*v:1.055f*powf(v,1/2.4f)-.055f; if(q->gamma_s>0){float t=v*v*(3-2*v);v=v+(t-v)*q->gamma_s;} p[c]=v*255; }
    size_t I=(size_t)y*w+x; Yp[I]=.299f*p[0]+.587f*p[1]+.114f*p[2]; Cb[I]=-.168736f*p[0]-.331264f*p[1]+.5f*p[2]; Cr[I]=.5f*p[0]-.418688f*p[1]-.081312f*p[2]; }
  if(q->sharpen>0){ float*t=malloc(n*4); memcpy(t,Yp,n*4); blurp(t,w,hh,1.0); for(size_t i=0;i<n;i++)Yp[i]+=q->sharpen*(Yp[i]-t[i]); free(t);}
  if(q->cblur>0){blurp(Cb,w,hh,q->cblur);blurp(Cr,w,hh,q->cblur);}
  #define CL(v) ((v)<0?0:(v)>255?255:(uint8_t)((v)+.5f))
  for(size_t i=0;i<n;i++)out[i]=CL(Yp[i]); uint8_t*U=out+n,*V=U+(w/2)*(hh/2);
  #pragma omp parallel for
  for(int y=0;y<hh/2;y++)for(int x=0;x<w/2;x++){ size_t a=(size_t)2*y*w+2*x; float cb=(Cb[a]+Cb[a+1]+Cb[a+w]+Cb[a+w+1])/4+128,cr=(Cr[a]+Cr[a+1]+Cr[a+w]+Cr[a+w+1])/4+128; U[y*(w/2)+x]=CL(cb);V[y*(w/2)+x]=CL(cr);}
  for(int c=0;c<3;c++)free(pl[c]); free(raw);free(Yp);free(Cb);free(Cr);
}
