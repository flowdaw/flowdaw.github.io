// FlowDAW standalone — per-track effects. Pure DSP, zero deps.
// EQ (RBJ biquads low/mid/high) -> linked-stereo compressor -> delay ->
// Schroeder reverb (4 combs + 2 allpass per channel). Preallocated delay
// lines in create; processBlock allocates nothing. latencySamples=0
// (delay/reverb are effects, not PDC latency). Bypass = bit-identical copy.
const clamp=(v,a,b,fb=a)=>{v=Number(v);if(v===Infinity)return b;if(v===-Infinity)return a;return Number.isFinite(v)?Math.min(b,Math.max(a,v)):fb};
export function biquadCoeffs(type,freq,q,gainDb,sampleRate){
  const sr=clamp(sampleRate,8000,192000,48000);
  const f=clamp(freq,10,sr*0.45,1000),Q=clamp(q,0.1,18,1),g=clamp(gainDb,-24,24,0);
  const w=2*Math.PI*f/sr,alpha=Math.sin(w)/(2*Q),cos=Math.cos(w),A=Math.pow(10,g/40);
  let b0,b1,b2,a0,a1,a2;
  if(type==='lowshelf'){const s=2*Math.sqrt(A)*alpha;
    b0=A*((A+1)-(A-1)*cos+s);b1=2*A*((A-1)-(A+1)*cos);b2=A*((A+1)-(A-1)*cos-s);
    a0=(A+1)+(A-1)*cos+s;a1=-2*((A-1)+(A+1)*cos);a2=(A+1)+(A-1)*cos-s;
  }else if(type==='highshelf'){const s=2*Math.sqrt(A)*alpha;
    b0=A*((A+1)+(A-1)*cos+s);b1=-2*A*((A-1)+(A+1)*cos);b2=A*((A+1)+(A-1)*cos-s);
    a0=(A+1)-(A-1)*cos+s;a1=2*((A-1)-(A+1)*cos);a2=(A+1)-(A-1)*cos-s;
  }else if(type==='peaking'){
    b0=1+alpha*A;b1=-2*cos;b2=1-alpha*A;a0=1+alpha/A;a1=-2*cos;a2=1-alpha/A;
  }else throw new RangeError(`unknown biquad type: ${type}`);
  return{b0:b0/a0,b1:b1/a0,b2:b2/a0,a1:a1/a0,a2:a2/a0};
}
const DEFAULTS=()=>({
  eq:{enabled:false,lowDb:0,lowHz:120,midDb:0,midHz:1000,midQ:1,highDb:0,highHz:8000},
  comp:{enabled:false,thresholdDb:-18,ratio:3,attackMs:5,releaseMs:120,makeupDb:0},
  delay:{enabled:false,timeMs:375,feedback:0.35,mix:0.25},
  reverb:{enabled:false,mix:0.25,decay:0.5},
});
function sanitizeParams(p){
  p.eq.lowDb=clamp(p.eq.lowDb,-18,18,0);p.eq.midDb=clamp(p.eq.midDb,-18,18,0);p.eq.highDb=clamp(p.eq.highDb,-18,18,0);
  p.eq.lowHz=clamp(p.eq.lowHz,30,1000,120);p.eq.midHz=clamp(p.eq.midHz,100,12000,1000);p.eq.highHz=clamp(p.eq.highHz,1000,18000,8000);p.eq.midQ=clamp(p.eq.midQ,0.3,10,1);
  p.comp.thresholdDb=clamp(p.comp.thresholdDb,-60,0,-18);p.comp.ratio=clamp(p.comp.ratio,1,20,3);
  p.comp.attackMs=clamp(p.comp.attackMs,0.1,500,5);p.comp.releaseMs=clamp(p.comp.releaseMs,10,2000,120);p.comp.makeupDb=clamp(p.comp.makeupDb,-12,24,0);
  p.delay.timeMs=clamp(p.delay.timeMs,1,2000,375);p.delay.feedback=clamp(p.delay.feedback,0,0.85,0.35);p.delay.mix=clamp(p.delay.mix,0,1,0.25);
  p.reverb.mix=clamp(p.reverb.mix,0,1,0.25);p.reverb.decay=clamp(p.reverb.decay,0,0.92,0.5);
  return p;
}
export function createTrackFx(sampleRate=48000,params={}){
  const sr=Math.round(clamp(sampleRate,8000,192000,48000));
  const p=sanitizeParams(Object.assign(DEFAULTS(),{}));
  const merge=(dst,src)=>{for(const k of Object.keys(src||{})){if(k==='__proto__'||k==='constructor'||k==='prototype')continue;if(!(k in dst))continue;if(src[k]&&typeof src[k]==='object'&&dst[k]&&typeof dst[k]==='object')merge(dst[k],src[k]);else if(typeof src[k]!=='object')dst[k]=src[k]}};
  merge(p,params);sanitizeParams(p);
  // EQ state [band][channel] {x1,x2,y1,y2}
  let coeffs=null;
  const eqState=Array.from({length:3},()=>[ {x1:0,x2:0,y1:0,y2:0},{x1:0,x2:0,y1:0,y2:0} ]);
  const refreshEq=()=>{coeffs=[
    biquadCoeffs('lowshelf',p.eq.lowHz,0.707,p.eq.lowDb,sr),
    biquadCoeffs('peaking',p.eq.midHz,p.eq.midQ,p.eq.midDb,sr),
    biquadCoeffs('highshelf',p.eq.highHz,0.707,p.eq.highDb,sr)];};
  refreshEq();
  let env=0;
  const maxDelay=Math.ceil(2*sr);
  const delayBuf=[new Float32Array(maxDelay),new Float32Array(maxDelay)];
  let delayPos=0;
  // Schroeder: comb lengths scaled from 44.1k reference
  const combLens=[1557,1617,1491,1422].map(v=>Math.max(2,Math.round(v*sr/44100)));
  const apLens=[225,556].map(v=>Math.max(2,Math.round(v*sr/44100)));
  const combs=[0,1].map(()=>combLens.map(L=>({buf:new Float32Array(L),pos:0,lp:0})));
  const allpass=[0,1].map(()=>apLens.map(L=>({buf:new Float32Array(L),pos:0})));
  const stats={sanitized:0,processed:0};
  const flush=x=>Math.abs(x)<1e-30?0:x;
  function processBlock(inL,inR,outL,outR){
    const n=Math.min(inL.length,inR.length,outL.length,outR.length);
    const any=p.eq.enabled||p.comp.enabled||p.delay.enabled||p.reverb.enabled;
    if(!any){for(let i=0;i<n;i++){outL[i]=inL[i];outR[i]=inR[i]}for(let i=n;i<outL.length;i++)outL[i]=0;for(let i=n;i<outR.length;i++)outR[i]=0;stats.processed+=n;return}
    const atk=Math.exp(-1/(p.comp.attackMs*0.001*sr));
    const rel=Math.exp(-1/(p.comp.releaseMs*0.001*sr));
    const thr=Math.pow(10,p.comp.thresholdDb/20);
    const makeup=Math.pow(10,p.comp.makeupDb/20);
    const dLen=Math.max(1,Math.min(maxDelay,Math.round(p.delay.timeMs*0.001*sr)));
    for(let i=0;i<n;i++){
      let l=inL[i],r=inR[i];
      if(!Number.isFinite(l)){l=0;stats.sanitized++}
      if(!Number.isFinite(r)){r=0;stats.sanitized++}
      if(p.eq.enabled){
        for(let b=0;b<3;b++){const c=coeffs[b];
          let s=eqState[b][0];let y=c.b0*l+c.b1*s.x1+c.b2*s.x2-c.a1*s.y1-c.a2*s.y2;
          s.x2=s.x1;s.x1=l;s.y2=s.y1;s.y1=flush(y);l=y;
          s=eqState[b][1];y=c.b0*r+c.b1*s.x1+c.b2*s.x2-c.a1*s.y1-c.a2*s.y2;
          s.x2=s.x1;s.x1=r;s.y2=s.y1;s.y1=flush(y);r=y;
        }
      }
      if(p.comp.enabled){
        const det=Math.max(Math.abs(l),Math.abs(r));
        env=det>env?atk*env+(1-atk)*det:rel*env+(1-rel)*det;
        let g=makeup;
        if(env>thr)g*=Math.pow(thr/env,1-1/p.comp.ratio);
        l*=g;r*=g;
      }
      if(p.delay.enabled){
        const dl=delayBuf[0][(delayPos-dLen+maxDelay)%maxDelay];
        const dr=delayBuf[1][(delayPos-dLen+maxDelay)%maxDelay];
        delayBuf[0][delayPos]=flush(l+dl*p.delay.feedback);
        delayBuf[1][delayPos]=flush(r+dr*p.delay.feedback);
        l=l*(1-p.delay.mix)+dl*p.delay.mix;
        r=r*(1-p.delay.mix)+dr*p.delay.mix;
        delayPos=(delayPos+1)%maxDelay;
      }
      if(p.reverb.enabled){
        const wet=[0,0],dry=[l,r];
        for(let ch=0;ch<2;ch++){
          let sum=0;
          for(const c of combs[ch]){
            const y=c.buf[c.pos];
            c.lp+=0.3*(y-c.lp);
            c.buf[c.pos]=flush(dry[ch]+c.lp*p.reverb.decay);
            c.pos=(c.pos+1)%c.buf.length;sum+=y;
          }
          let v=sum*0.25;
          for(const a of allpass[ch]){
            const y=a.buf[a.pos]-0.5*v;
            a.buf[a.pos]=flush(v+0.5*y);
            a.pos=(a.pos+1)%a.buf.length;v=y;
          }
          wet[ch]=v;
        }
        l=l*(1-p.reverb.mix)+wet[0]*p.reverb.mix;
        r=r*(1-p.reverb.mix)+wet[1]*p.reverb.mix;
      }
      outL[i]=flush(l);outR[i]=flush(r);
    }
    for(let i=n;i<outL.length;i++)outL[i]=0;for(let i=n;i<outR.length;i++)outR[i]=0;
    stats.processed+=n;
  }
  return{
    processBlock,stats,latencySamples:0,sampleRate:sr,
    get params(){return JSON.parse(JSON.stringify(p))},
    setParams(next={}){merge(p,next);sanitizeParams(p);refreshEq()},
    reset(){
      for(const band of eqState)for(const s of band)s.x1=s.x2=s.y1=s.y2=0;
      env=0;delayBuf[0].fill(0);delayBuf[1].fill(0);delayPos=0;
      for(const ch of combs)for(const c of ch){c.buf.fill(0);c.pos=0;c.lp=0}
      for(const ch of allpass)for(const a of ch){a.buf.fill(0);a.pos=0}
    },
  };
}
