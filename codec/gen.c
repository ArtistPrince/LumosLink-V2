// search for good shift tables and measure frame error rate on an AWGN channel
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <math.h>
#include "ldpc.h"
static uint64_t S=88172645463325252ull; static uint32_t R(){S^=S<<13;S^=S>>7;S^=S<<17;return S>>32;} static double U(){return (R()+.5)/4294967296.;}
static int cyc4(Code*c,int j){ for(int a=0;a<c->mb;a++)for(int b=a+1;b<c->mb;b++){ if(c->s[a][j]<0||c->s[b][j]<0)continue; int d=(c->s[a][j]-c->s[b][j]+Z)%Z; for(int k=0;k<NB;k++){if(k==j||c->s[a][k]<0||c->s[b][k]<0)continue; if((c->s[a][k]-c->s[b][k]+Z)%Z==d)return 1;}} return 0;}
static int cyc6(Code*c,int j){ int n=0; int m=c->mb; for(int a=0;a<m;a++)for(int b=0;b<m;b++){ if(a==b||c->s[a][j]<0||c->s[b][j]<0)continue; for(int e=0;e<m;e++){ if(e==a||e==b)continue; for(int k=0;k<NB;k++){ if(k==j||c->s[b][k]<0||c->s[e][k]<0)continue; for(int l=0;l<NB;l++){ if(l==j||l==k||c->s[e][l]<0||c->s[a][l]<0)continue; int t=c->s[a][j]-c->s[b][j]+c->s[b][k]-c->s[e][k]+c->s[e][l]-c->s[a][l]; if(((t%Z)+Z)%Z==0)n++; }}}} return n; }
static int build(Code*c,int mb,const int*wt){ memset(c->s,-1,sizeof c->s); c->mb=mb; int kb=NB-mb; for(int r=0;r<mb-1;r++){c->s[r][kb+1+r]=0;c->s[r+1][kb+1+r]=0;} c->s[0][kb]=1;c->s[mb/2][kb]=0;c->s[mb-1][kb]=1;
  int deg[MAXMB]={0}; for(int j=0;j<kb;j++){ int w=wt[j]; int best=1<<30; int8_t bs[MAXMB]; for(int t=0;t<(mb<=6?60:40);t++){ int8_t old[MAXMB]; memset(old,-1,sizeof old); 
      int pick[MAXMB]; double key[MAXMB]; for(int r=0;r<mb;r++)key[r]=deg[r]+U()*1.2; char used[MAXMB]={0}; for(int q=0;q<w;q++){int b=-1; for(int r=0;r<mb;r++)if(!used[r]&&(b<0||key[r]<key[b]))b=r; used[b]=1;pick[q]=b;old[b]=R()%Z;}
      for(int r=0;r<mb;r++)c->s[r][j]=old[r]; if(cyc4(c,j))continue; int k=cyc6(c,j); if(k<best){best=k;memcpy(bs,old,sizeof bs);} } if(best==1<<30)return 0; for(int r=0;r<mb;r++){c->s[r][j]=bs[r]; if(bs[r]>=0)deg[r]++;} } return 1; }
static double fer(Code*c,double ebs,int n,double*ber){ // ebs = Es/N0 dB
  double sg=sqrt(.5/pow(10,ebs/10)); int kb=NB-c->mb,bad=0; long rb=0; for(int t=0;t<n;t++){ uint8_t x[NBITS]; int8_t L[NBITS]; for(int i=0;i<kb*Z;i++)x[i]=R()&1; ldpc_encode(c,x); for(int i=0;i<NBITS;i+=2){double r=sqrt(-2*log(U())),a=6.283185307*U(); double g[2]={r*cos(a),r*sin(a)}; for(int k=0;k<2;k++){double y=(1-2*x[i+k])+sg*g[k]; rb+=(y<0)!=x[i+k]; double l=y*2/(sg*sg)*2.0; L[i+k]=l>60?60:l<-60?-60:l;}} if(!ldpc_decode(c,L,15)){bad++;continue;} for(int i=0;i<NBITS;i++)if((L[i]<0)!=x[i]){bad++;break;} } *ber=rb/(double)n/NBITS; return bad/(double)n; }
int main(int ac,char**av){ int mb=atoi(av[1]); double pt=atof(av[2]); int tries=atoi(av[3]); S^=mb*7777777ull; double best=2; Code B; int bw[4]={0}; int kb=NB-mb;
  for(int t=0;t<tries;t++){ Code c; int wt[NB]; int hi=R()%5, hw= mb>=9? 6+R()%5 : mb>=6?5+R()%2: 4; if(hw>mb)hw=mb; int two= mb>=9?R()%2*(R()%6):0; for(int j=0;j<kb;j++)wt[j]=3; if(mb==4)hi=R()%(kb+1); for(int j=0;j<hi;j++)wt[j]=hw; (void)two; if(mb==6){int f=R()%12; for(int j=hi;j<hi+f&&j<kb;j++)wt[j]=4;}
    if(!build(&c,mb,wt))continue; double b; double f=fer(&c,pt,400,&b); if(f<best*1.3+.004){ f=fer(&c,pt,4000,&b); if(f<best){best=f;B=c;bw[0]=hi;bw[1]=hw;} } }
  fprintf(stderr,"mb=%d rate=%.3f hi=%d hw=%d\n",mb,kb/33.,bw[0],bw[1]); for(double e=pt-1;e<=pt+1.01;e+=.25){double b;double f=fer(&B,e,3000,&b);fprintf(stderr,"  Es/N0 %.2f dB raw BER %.3f%% FER %.4f\n",e,b*100,f);}
  printf("{%d,{",mb); for(int r=0;r<MAXMB;r++){printf("{");for(int j=0;j<NB;j++)printf("%d%s",r<mb?B.s[r][j]:-1,j<NB-1?",":"");printf("}%s",r<MAXMB-1?",\n":"");} printf("}},\n"); }
