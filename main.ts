// Undervisited Radar: ranks Roblox games under 25k visits most likely
// to pass 100k in 30 days. Deterministic, stdlib only, no network.
import fs from'node:fs';
let A=Math.min,B=Math.max,L=Math.log,E=Math.exp,I=process.env.MAKEFUN_INPUT_DIR||'/input',O=process.env.MAKEFUN_OUTPUT_DIR||'/output';
let m=a=>{a=[...a].sort((x,y)=>x-y);let n=a.length;return n%2?a[n>>1]:(a[n/2-1]+a[n/2])/2};
let V=g=>Array.isArray(g.daily_visits)?g.daily_visits:[];
function p(g){
let v=V(g),n=A(+g.days_since_release||0,v.length),t=v.slice(v.length-n),z=t.filter(v=>v>0);
if(!z.length)return null;
let d=m(t);if(d<=0)d=m(z);
let l=.2*d,h=5*d,y=t.map(v=>L(B(A(B(v,l),h),1))),q=y.length,c=(q-1)/2,s=y.reduce((a,b)=>a+b,0)/q,u=0,w=0;
y.forEach((k,i)=>{u+=(i-c)**2;w+=(i-c)*(k-s)});
let r=u?w/u:0,a=s-r*c,e=0;
if(q>=3&&u>0)e=Math.sqrt(B(y.reduce((f,k,i)=>f+(k-(a+r*i))**2,0),0)/(q-2)/u);
let o=r-Math.sign(r)*.5*e;if((r>0)!==(o>0))o=0;
let k=y.some((_,i)=>{let f=E(a+r*i);return f>0&&t[i]>3*f}),x=A(m(z.slice(-3)),3*d);
let F=g.visits>0?g.favorites/g.visits:0,Q=A(F/.06,1),S=A(B((g.avg_session_min-8)/16,0),1),H=21*(.5+.5*(.55*Q+.45*S));
if(k)H*=.4;
let T=+g.visits||0;
for(let i=1;i<=30;i++)T+=x*E(o*A(i,H));
return{id:String(g.id),proj:T,r:o,d:+g.days_since_release||0}
}
function D(G){
let v=[];
for(let g of G){
if(!(g.visits>=25000)||!(g.days_since_release>=14))continue;
let d=V(g);
if(d.length<3)continue;
let a=(d[0]+d[1]+d[2])/3,b=(d[d.length-3]+d[d.length-2]+d[d.length-1])/3;
if(a>0)v.push(L(b/a))
}
if(!v.length)return 0;
v.sort((x,y)=>x-y);
return v[v.length>>1]
}
function R(G){
let S=G.filter(g=>g&&typeof g.id==='string'&&+g.visits<25000).map(p).filter(Boolean),d=D(G),C=(a,b)=>-a.proj+b.proj;
if(d<-.175)return[];
let o=S.filter(x=>x.d>=5),s=o.filter(x=>x.proj>=120000&&x.r>=.06).sort(C);
if(d>.1){
let P=s.slice(0,10).map(x=>x.id);
if(s.length>=8&&P.length<10){
o.filter(x=>!P.includes(x.id)&&x.proj>=100000).sort(C).forEach(x=>P.length<10&&P.push(x.id));
S.filter(x=>x.d<5&&!P.includes(x.id)&&x.proj>=100000&&x.r>=.06).sort(C).slice(0,2).forEach(x=>P.length<10&&P.push(x.id))
}
return P
}
let k=d<-.03?3:6,P=s.slice(0,k).map(x=>x.id);
o.filter(x=>!P.includes(x.id)&&x.proj>=90000&&x.r>=.06).sort(C).forEach(x=>P.length<k&&P.push(x.id));
return P
}
fs.mkdirSync(O,{recursive:true});
for(let f of fs.readdirSync(I).filter(f=>f.endsWith('.in')).sort()){
let i=f.slice(0,-3),r=[];
try{let s=JSON.parse(fs.readFileSync(`${I}/${f}`,'utf8'));if(s&&Array.isArray(s.games))r=R(s.games)}catch{r=[]}
fs.writeFileSync(`${O}/${i}.out`,JSON.stringify({ranked:r}))
}
