// Quasi-cyclic LDPC code, n = 33 x 48 = 1584 bits. Layered normalised min-sum decoder on int8.
#ifndef LDPC_H
#define LDPC_H
#include <stdint.h>
#define Z 48
#define NB 33
#define NBITS (Z*NB)
#define MAXMB 12
#define MAXDEG 32
#ifdef __wasm__
#include <wasm_simd128.h>
typedef v128_t V;
#define VL(p) wasm_v128_load(p)
#define VS(p,v) wasm_v128_store(p,v)
#define VADDS(a,b) wasm_i8x16_add_sat(a,b)
#define VSUBS(a,b) wasm_i8x16_sub_sat(a,b)
#define VMIN(a,b) wasm_u8x16_min(a,b)
#define VMAX(a,b) wasm_u8x16_max(a,b)
#define VABS(a) wasm_i8x16_abs(a)
#define VXOR(a,b) wasm_v128_xor(a,b)
#define VAND(a,b) wasm_v128_and(a,b)
#define VOR(a,b) wasm_v128_or(a,b)
#define VEQ(a,b) wasm_i8x16_eq(a,b)
#define VSET(x) wasm_i8x16_splat(x)
#define VSEL(m,a,b) wasm_v128_bitselect(a,b,m)
#define VSGN(a) wasm_i8x16_shr(a,7)
#define VSUB(a,b) wasm_i8x16_sub(a,b)
#define VSHR1(a) wasm_u8x16_shr(a,1)
#define VSHR2(a) wasm_u8x16_shr(a,2)
#define VANY(a) wasm_v128_any_true(a)
#else
#include <immintrin.h>
typedef __m128i V;
#define VL(p) _mm_loadu_si128((const V*)(p))
#define VS(p,v) _mm_storeu_si128((V*)(p),v)
#define VADDS(a,b) _mm_adds_epi8(a,b)
#define VSUBS(a,b) _mm_subs_epi8(a,b)
#define VMIN(a,b) _mm_min_epu8(a,b)
#define VMAX(a,b) _mm_max_epu8(a,b)
#define VABS(a) _mm_abs_epi8(a)
#define VXOR(a,b) _mm_xor_si128(a,b)
#define VAND(a,b) _mm_and_si128(a,b)
#define VOR(a,b) _mm_or_si128(a,b)
#define VEQ(a,b) _mm_cmpeq_epi8(a,b)
#define VSET(x) _mm_set1_epi8(x)
#define VSEL(m,a,b) _mm_blendv_epi8(b,a,m)
#define VSGN(a) _mm_cmpgt_epi8(_mm_setzero_si128(),a)
#define VSUB(a,b) _mm_sub_epi8(a,b)
#define VSHR1(a) _mm_and_si128(_mm_srli_epi16(a,1),_mm_set1_epi8(0x7f))
#define VSHR2(a) _mm_and_si128(_mm_srli_epi16(a,2),_mm_set1_epi8(0x3f))
#define VANY(a) (_mm_movemask_epi8(_mm_cmpeq_epi8(a,_mm_setzero_si128()))!=0xffff)
#endif
#ifdef __wasm__
#define LLTLS
#else
#define LLTLS __thread
#endif
typedef struct { int mb; int8_t s[MAXMB][NB]; } Code;   // shift, -1 = zero block

// info bits are columns 0..kb-1; parity columns kb.. : first has weight 3, the rest are dual diagonal
static void ldpc_encode(const Code*c,uint8_t*x){ // x: NBITS bytes 0/1, info part filled
  int mb=c->mb,kb=NB-mb; uint8_t lam[MAXMB][Z]; __builtin_memset(lam,0,sizeof lam);
  for(int r=0;r<mb;r++)for(int j=0;j<kb;j++){int s=c->s[r][j]; if(s<0)continue; const uint8_t*p=x+j*Z; for(int i=0;i<Z-s;i++)lam[r][i]^=p[i+s]; for(int i=Z-s;i<Z;i++)lam[r][i]^=p[i+s-Z];}
  uint8_t*p0=x+kb*Z; __builtin_memset(p0,0,Z); for(int r=0;r<mb;r++)for(int i=0;i<Z;i++)p0[i]^=lam[r][i];
  uint8_t*prev=0;
  for(int r=0;r<mb-1;r++){ uint8_t*p=x+(kb+1+r)*Z; int s=c->s[r][kb]; for(int i=0;i<Z;i++){uint8_t v=lam[r][i]; if(s>=0){int k=i+s;v^=p0[k>=Z?k-Z:k];} if(prev)v^=prev[i]; p[i]=v;} prev=p; }
}
// L: NBITS int8 channel values, positive = bit 0. Returns iterations used, or 0 on failure. Hard bits in out.
static int ldpc_decode(const Code*c,int8_t*L,int maxit){
  int mb=c->mb; static LLTLS int8_t M[MAXMB][NB][Z] __attribute__((aligned(16))); static LLTLS int8_t T[MAXDEG][Z] __attribute__((aligned(16)));
  int8_t rot[NB]; __builtin_memset(rot,0,NB); __builtin_memset(M,0,sizeof(int8_t)*Z*NB*mb);
  int clean=0;
  for(int it=1;it<=maxit;it++){
    for(int r=0;r<mb;r++){
      V m1[3],m2[3],sg[3],syn[3],ix[3]; for(int k=0;k<3;k++){m1[k]=m2[k]=VSET(127);sg[k]=syn[k]=VSET(0);ix[k]=VSET(-1);}
      int d=0;
      for(int j=0;j<NB;j++){ int s=c->s[r][j]; if(s<0)continue; int8_t*q=L+j*Z; int del=s-rot[j]; if(del<0)del+=Z; V a[3];
        if(del){ int8_t t[96]; V u0=VL(q),u1=VL(q+16),u2=VL(q+32); VS(t,u0);VS(t+16,u1);VS(t+32,u2);VS(t+48,u0);VS(t+64,u1);VS(t+80,u2); a[0]=VL(t+del);a[1]=VL(t+del+16);a[2]=VL(t+del+32);} else {a[0]=VL(q);a[1]=VL(q+16);a[2]=VL(q+32);}
        rot[j]=s; int8_t*m=M[r][j]; V id=VSET(d);
        for(int k=0;k<3;k++){ syn[k]=VXOR(syn[k],VSGN(a[k])); V t=VSUBS(a[k],VL(m+16*k)); VS(T[d]+16*k,t); V ab=VMIN(VABS(t),VSET(127)); V s1=VSGN(t); sg[k]=VXOR(sg[k],s1);
          V lt=VEQ(VMIN(ab,m1[k]),ab); lt=VAND(lt,VXOR(VEQ(ab,m1[k]),VSET(-1))); m2[k]=VSEL(lt,m1[k],VMIN(m2[k],ab)); ix[k]=VSEL(lt,id,ix[k]); m1[k]=VSEL(lt,ab,m1[k]); }
        d++; }
      if(VANY(VOR(VOR(syn[0],syn[1]),syn[2])))clean=0; else clean++;
      // scale 0.75
      for(int k=0;k<3;k++){ m1[k]=VSUB(m1[k],VSHR2(m1[k])); m2[k]=VSUB(m2[k],VSHR2(m2[k])); }
      d=0;
      for(int j=0;j<NB;j++){ if(c->s[r][j]<0)continue; int8_t*q=L+j*Z,*m=M[r][j]; V id=VSET(d);
        for(int k=0;k<3;k++){ V t=VL(T[d]+16*k); V mg=VSEL(VEQ(ix[k],id),m2[k],m1[k]); V s1=VXOR(sg[k],VSGN(t)); V nm=VSUB(VXOR(mg,s1),s1); VS(m+16*k,nm); VS(q+16*k,VADDS(t,nm)); }
        d++; }
      if(clean>=mb) goto done;
    }
  }
  clean=-1;
done:
  for(int j=0;j<NB;j++){ int del=Z-rot[j]; if(del<Z){ int8_t t[96]; int8_t*q=L+j*Z; __builtin_memcpy(t,q,Z);__builtin_memcpy(t+Z,q,Z); __builtin_memcpy(q,t+del,Z);} }
  return clean<0?0:1;
}
#endif
