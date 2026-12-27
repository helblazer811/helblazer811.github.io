const d=`
struct Params { n: u32, P: u32, K: u32, eta: f32 };
@group(0) @binding(0) var<uniform> prm: Params;
`,l=d+`
@group(0) @binding(1) var<storage, read> Gw: array<f32>;
@group(0) @binding(2) var<storage, read> Cw: array<f32>;
@group(0) @binding(3) var<storage, read> Y: array<f32>;
@group(0) @binding(4) var<storage, read_write> Z: array<f32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let p = g.x;
  let i0 = g.y * 4u;
  if (p >= prm.P || i0 >= prm.n) { return; }
  var s: array<f32, 4>;
  for (var r = 0u; r < 4u; r++) { s[r] = 0.0; }
  for (var j = 0u; j < prm.n; j++) {
    let y = Y[j * prm.P + p];
    for (var r = 0u; r < 4u; r++) {
      let i = min(i0 + r, prm.n - 1u);
      s[r] += Gw[i * prm.n + j] * y;
    }
  }
  for (var r = 0u; r < 4u; r++) {
    let i = i0 + r;
    if (i < prm.n) {
      let k = i * prm.P + p;
      Z[k] = Y[k] - prm.eta * (s[r] - Cw[k]);
    }
  }
}`,m=d+`
@group(0) @binding(1) var<storage, read> Z: array<f32>;
@group(0) @binding(2) var<storage, read> A: array<f32>;
@group(0) @binding(3) var<storage, read> Y: array<f32>;
@group(0) @binding(4) var<storage, read_write> An: array<f32>;
@group(0) @binding(5) var<storage, read> thr: array<f32>;
@group(0) @binding(6) var<storage, read_write> stats: array<f32>;
var<workgroup> r0: array<f32, 256>;
var<workgroup> r1: array<f32, 256>;
var<workgroup> r2: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) l: u32) {
  let i = wid.x;
  let o = i * prm.P;
  var s = 0.0;
  for (var k = l; k < prm.P; k += 256u) { let v = max(Z[o + k], 0.0); s += v * v; }
  r0[l] = s;
  workgroupBarrier();
  for (var h = ${256/2}u; h > 0u; h >>= 1u) { if (l < h) { r0[l] += r0[l + h]; } workgroupBarrier(); }
  let nrm = sqrt(r0[0]);
  var sc = 0.0;
  if (nrm > thr[i]) { sc = 1.0 - thr[i] / nrm; }
  var dot = 0.0; var ch = 0.0; var nn = 0.0;
  for (var k = l; k < prm.P; k += 256u) {
    let v = max(Z[o + k], 0.0) * sc;
    An[o + k] = v;
    let d = v - A[o + k];
    dot += (Y[o + k] - v) * d;
    ch += d * d;
    nn += v * v;
  }
  workgroupBarrier();
  r0[l] = dot; r1[l] = ch; r2[l] = nn;
  workgroupBarrier();
  for (var h = ${256/2}u; h > 0u; h >>= 1u) {
    if (l < h) { r0[l] += r0[l + h]; r1[l] += r1[l + h]; r2[l] += r2[l + h]; }
    workgroupBarrier();
  }
  if (l == 0u) { stats[i * 4u] = r0[0]; stats[i * 4u + 1u] = r1[0]; stats[i * 4u + 2u] = r2[0]; }
}`,v=d+`
@group(0) @binding(1) var<storage, read> stats: array<f32>;
@group(0) @binding(2) var<storage, read_write> state: array<f32>;
var<workgroup> r0: array<f32, 256>;
var<workgroup> r1: array<f32, 256>;
var<workgroup> r2: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(local_invocation_index) l: u32) {
  var dot = 0.0; var ch = 0.0; var nn = 0.0;
  for (var i = l; i < prm.n; i += 256u) { dot += stats[i * 4u]; ch += stats[i * 4u + 1u]; nn += stats[i * 4u + 2u]; }
  r0[l] = dot; r1[l] = ch; r2[l] = nn;
  workgroupBarrier();
  for (var h = ${256/2}u; h > 0u; h >>= 1u) {
    if (l < h) { r0[l] += r0[l + h]; r1[l] += r1[l + h]; r2[l] += r2[l + h]; }
    workgroupBarrier();
  }
  if (l == 0u) {
    let t = state[0];
    if (r0[0] > 0.0) { state[0] = 1.0; state[1] = 0.0; }  // gradient restart
    else { let tn = (1.0 + sqrt(1.0 + 4.0 * t * t)) / 2.0; state[1] = (t - 1.0) / tn; state[0] = tn; }
    state[2] = r1[0]; state[3] = r2[0];
  }
}`,b=d+`
@group(0) @binding(1) var<storage, read_write> A: array<f32>;
@group(0) @binding(2) var<storage, read_write> Y: array<f32>;
@group(0) @binding(3) var<storage, read> An: array<f32>;
@group(0) @binding(4) var<storage, read> state: array<f32>;
@compute @workgroup_size(256)
fn main(@builtin(global_invocation_id) g: vec3<u32>) {
  let p = g.x; let i = g.y;
  if (p >= prm.P || i >= prm.n) { return; }
  let k = i * prm.P + p;
  let v = An[k];
  Y[k] = v + state[1] * (v - A[k]);
  A[k] = v;
}`,w=d+`
@group(0) @binding(1) var<storage, read> GcW: array<f32>;
@group(0) @binding(2) var<storage, read> Ak: array<f32>;
@group(0) @binding(3) var<storage, read> C: array<f32>;
@group(0) @binding(4) var<storage, read_write> out: array<f32>;
var<workgroup> r0: array<f32, 256>;
@compute @workgroup_size(256)
fn main(@builtin(workgroup_id) wid: vec3<u32>, @builtin(local_invocation_index) l: u32) {
  let c = wid.x + wid.y * 65535u;
  if (c >= prm.K) { return; }
  var acc = 0.0;
  for (var k = l; k < prm.P; k += 256u) {
    var ga = 0.0;
    for (var j = 0u; j < prm.n; j++) { ga += GcW[c * prm.n + j] * Ak[j * prm.P + k]; }
    let v = max(C[c * prm.P + k] - ga, 0.0);
    acc += v * v;
  }
  r0[l] = acc;
  workgroupBarrier();
  for (var h = ${256/2}u; h > 0u; h >>= 1u) { if (l < h) { r0[l] += r0[l + h]; } workgroupBarrier(); }
  if (l == 0u) { out[c] = r0[0]; }
}`;class c{static async create(e){const s=await navigator.gpu.requestAdapter({powerPreference:"high-performance"});if(!s)return null;const t=e.K*e.P*4,i=await s.requestDevice({requiredLimits:{maxStorageBufferBindingSize:Math.min(s.limits.maxStorageBufferBindingSize,Math.max(t,134217728)),maxBufferSize:Math.min(s.limits.maxBufferSize,Math.max(t,268435456))}}),p=new c(i,e);return p.adapterInfo=s.info?`${s.info.vendor} ${s.info.architecture}`.trim():"",p}constructor(e,s){this.name="webgpu",this.d=e,this.p=s;const{K:t,P:i}=s,p=GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_DST|GPUBufferUsage.COPY_SRC,a=(n,u=p)=>e.createBuffer({size:Math.max(16,n),usage:u});this.b={prm:a(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),prmK:a(16,GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST),Gw:a(t*t*4),Cw:a(t*i*4),C:a(t*i*4),GcW:a(t*t*4),Ak:a(t*i*4),A:a(t*i*4),Y:a(t*i*4),Z:a(t*i*4),An:a(t*i*4),thr:a(t*4),stats:a(t*16),state:a(16),out:a(t*4),rdState:a(16,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),rdOut:a(t*4,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST),rdA:a(t*i*4,GPUBufferUsage.MAP_READ|GPUBufferUsage.COPY_DST)},e.queue.writeBuffer(this.b.C,0,s.C);const o=n=>e.createComputePipeline({layout:"auto",compute:{module:e.createShaderModule({code:n}),entryPoint:"main"}}),r=this.b,f=(n,u)=>e.createBindGroup({layout:n.getBindGroupLayout(0),entries:u.map((g,h)=>({binding:h,resource:{buffer:g}}))});this.pl={grad:o(l),prox:o(m),red:o(v),mom:o(b),kkt:o(w)},this.bg={grad:f(this.pl.grad,[r.prm,r.Gw,r.Cw,r.Y,r.Z]),prox:f(this.pl.prox,[r.prm,r.Z,r.A,r.Y,r.An,r.thr,r.stats]),red:f(this.pl.red,[r.prm,r.stats,r.state]),mom:f(this.pl.mom,[r.prm,r.A,r.Y,r.An,r.state]),kkt:f(this.pl.kkt,[r.prmK,r.GcW,r.Ak,r.C,r.out])}}params(e,s,t="prm"){const i=new ArrayBuffer(16);new Uint32Array(i,0,3).set([e,this.p.P,this.p.K]),new Float32Array(i,12,1)[0]=s,this.d.queue.writeBuffer(this.b[t],0,i)}async setWorking(e,s){const{K:t,P:i,G:p,C:a}=this.p,o=e.length;this.n=o;const r=new Float32Array(o*o);for(let u=0;u<o;u++)for(let g=0;g<o;g++)r[u*o+g]=p[e[u]*t+e[g]];const f=new Float32Array(o*i);for(let u=0;u<o;u++)f.set(a.subarray(e[u]*i,(e[u]+1)*i),u*i);const n=this.d.queue;n.writeBuffer(this.b.Gw,0,r),n.writeBuffer(this.b.Cw,0,f),n.writeBuffer(this.b.A,0,s),n.writeBuffer(this.b.Y,0,s),n.writeBuffer(this.b.state,0,new Float32Array([1,0,0,0]))}async iterate(e,s,t){const{P:i}=this.p,p=this.n;this.params(p,s),this.d.queue.writeBuffer(this.b.thr,0,t);const a=this.d.createCommandEncoder(),o=Math.ceil(i/256),r=a.beginComputePass();for(let n=0;n<e;n++)r.setPipeline(this.pl.grad),r.setBindGroup(0,this.bg.grad),r.dispatchWorkgroups(o,Math.ceil(p/4)),r.setPipeline(this.pl.prox),r.setBindGroup(0,this.bg.prox),r.dispatchWorkgroups(p),r.setPipeline(this.pl.red),r.setBindGroup(0,this.bg.red),r.dispatchWorkgroups(1),r.setPipeline(this.pl.mom),r.setBindGroup(0,this.bg.mom),r.dispatchWorkgroups(o,p);r.end(),a.copyBufferToBuffer(this.b.state,0,this.b.rdState,0,16),this.d.queue.submit([a.finish()]),await this.b.rdState.mapAsync(GPUMapMode.READ);const f=new Float32Array(this.b.rdState.getMappedRange().slice(0));return this.b.rdState.unmap(),{ch:f[2],nn:f[3]}}async readA(e){const s=e*this.p.P*4,t=this.d.createCommandEncoder();t.copyBufferToBuffer(this.b.A,0,this.b.rdA,0,s),this.d.queue.submit([t.finish()]),await this.b.rdA.mapAsync(GPUMapMode.READ,0,s);const i=new Float32Array(this.b.rdA.getMappedRange(0,s).slice(0));return this.b.rdA.unmap(),i}async kkt(e,s){const{K:t,G:i}=this.p,p=e.length;if(p){const f=new Float32Array(t*p);for(let n=0;n<t;n++)for(let u=0;u<p;u++)f[n*p+u]=i[n*t+e[u]];this.d.queue.writeBuffer(this.b.GcW,0,f),this.d.queue.writeBuffer(this.b.Ak,0,s)}this.params(p,0,"prmK");const a=this.d.createCommandEncoder(),o=a.beginComputePass();o.setPipeline(this.pl.kkt),o.setBindGroup(0,this.bg.kkt),o.dispatchWorkgroups(Math.min(t,65535),Math.ceil(t/65535)),o.end(),a.copyBufferToBuffer(this.b.out,0,this.b.rdOut,0,t*4),this.d.queue.submit([a.finish()]),await this.b.rdOut.mapAsync(GPUMapMode.READ);const r=new Float32Array(this.b.rdOut.getMappedRange().slice(0));return this.b.rdOut.unmap(),r}destroy(){for(const e of Object.values(this.b))e.destroy();this.d.destroy()}}export{c as GpuBackend};
