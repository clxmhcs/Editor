import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createReaderHandler, canonicalDayiUrl } from '../reader/src/worker.mjs';
import { MAX_HTML_BYTES } from '../reader/src/dayi-parser.mjs';

const ORIGIN='https://clxmhcs.github.io', SOURCE='https://m.dayi.org.cn/cmedical/123';
const endpoint='https://reader.example.invalid/api/read';
const goodEnv={READER_RATE_LIMITER:{limit:async()=>({success:true})}};
const req=(url=SOURCE,options={})=>new Request(`${endpoint}?url=${encodeURIComponent(url)}`,{headers:{Origin:ORIGIN},...options});
const html=`<!doctype html><h1>测试页</h1><div class="card-sick-name"><h1>虚构资料</h1></div><div id="tab-container"><h2 class="van-tab__text">概述</h2><h2 class="van-tab__text">功效作用</h2><div class="van-tabs__track">${['概述','测试功能'].map((label,i)=>`<div class="van-tab__pane-wrapper"><div class="van-tab__pane"><div class="long-container"><div class="public-container"><div class="single-container">${i?`<div class="title-line"><div class="title"><p>${label}</p></div></div>`:''}<div class="_long-field-content"><p>虚构正文</p><div class="ad-content">广告广告</div></div></div></div></div></div></div>`).join('')}</div></div>`;
const reply=(body=html,status=200,headers={'Content-Type':'text/html; charset=utf-8'})=>new Response(body,{status,headers});
const responseFor=async (fetchImpl,request=req(),env=goodEnv,opts={})=>createReaderHandler({fetchImpl,...opts})(request,env);
async function assertCode(res,status,code){assert.equal(res.status,status);assert.equal((await res.json()).error.code,code);}

test('canonical URL drops query and fragment; forbids arbitrary hosts, credentials, ports and paths',()=>{
  assert.equal(canonicalDayiUrl(`${SOURCE}/?from=demo#test`),SOURCE);
  for(const bad of ['http://m.dayi.org.cn/cmedical/123','https://m.dayi.org.cn.evil.invalid/cmedical/123','https://evil.invalid@ m.dayi.org.cn/cmedical/123','https://someone@m.dayi.org.cn/cmedical/123','https://m.dayi.org.cn:8443/cmedical/123','https://127.0.0.1/cmedical/123','https://m.dayi.org.cn/drug/123','https://m.dayi.org.cn/cmedical/%31','https://m.dayi.org.cn/cmedical/0','file:///tmp/private','https://m.dayi.org.cn/cmedical/123/extra'])assert.throws(()=>canonicalDayiUrl(bad),bad);
});
test('only the canonical URL is fetched; no incoming Token, cookie or Origin forwarded',async()=>{
  const r=await responseFor(async (url,opts)=>{assert.equal(url,SOURCE);assert.equal(opts.redirect,'manual');assert.equal(opts.credentials,'omit');assert.deepEqual(opts.headers,{Accept:'text/html'});return reply();},req(`${SOURCE}?from=share`,{headers:{Origin:ORIGIN,Authorization:'Bearer fictional-token',Cookie:'fictional-cookie'}}));
  assert.equal(r.status,200);assert.equal(r.headers.get('Access-Control-Allow-Origin'),ORIGIN);assert.equal(r.headers.get('Access-Control-Allow-Credentials'),null);assert.equal(r.headers.get('Cache-Control'),'no-store');
  const body=await r.json();assert.equal(body.ok,true);assert.equal(body.sourceUrl,SOURCE);assert.equal(body.title,'虚构资料');assert.equal(body.sections.length,2);assert.ok(!JSON.stringify(body).includes('广告广告'));
});
test('rejects absent/wrong/null origin, unsupported routes, duplicate URL, and non-GET before network',async()=>{
  const forbidden=()=>{throw new Error('network should not be called');};
  for(const origin of [null,'null','https://evil.invalid','https://clxmhcs.github.io.evil.invalid']){const headers=origin?{Origin:origin}:{};const r=await responseFor(forbidden,req(SOURCE,{headers}));assert.equal(r.headers.get('Access-Control-Allow-Origin'),null);await assertCode(r,403,'ORIGIN_NOT_ALLOWED');}
  await assertCode(await responseFor(forbidden,new Request('https://reader.example.invalid/other',{headers:{Origin:ORIGIN}})),404,'NOT_FOUND');
  await assertCode(await responseFor(forbidden,new Request(`${endpoint}?url=a&url=b`,{headers:{Origin:ORIGIN}})),400,'INVALID_URL');
  await assertCode(await responseFor(forbidden,req(SOURCE,{method:'POST'})),405,'METHOD_NOT_ALLOWED');
  await assertCode(await responseFor(forbidden,req('https://evil.invalid/cmedical/123')),400,'UNSUPPORTED_URL');
});
test('CORS preflight accepts only a GET with no custom headers',async()=>{
  const f=()=>{throw new Error('network should not be called');};
  const r=await responseFor(f,req(SOURCE,{method:'OPTIONS',headers:{Origin:ORIGIN,'Access-Control-Request-Method':'GET'}}));
  assert.equal(r.status,204);assert.equal(r.headers.get('Access-Control-Allow-Origin'),ORIGIN);assert.equal(r.headers.get('Access-Control-Allow-Headers'),null);
  await assertCode(await responseFor(f,req(SOURCE,{method:'OPTIONS',headers:{Origin:ORIGIN,'Access-Control-Request-Method':'GET','Access-Control-Request-Headers':'authorization'}})),400,'INVALID_PREFLIGHT');
});
test('rate limiter is mandatory and failure/denial never fetches the source',async()=>{
  const f=()=>{throw new Error('network should not be called');};
  await assertCode(await responseFor(f,req(),{}),503,'RATE_LIMIT_UNAVAILABLE');
  await assertCode(await responseFor(f,req(),{READER_RATE_LIMITER:{limit:async()=>{throw new Error('offline');}}}),503,'RATE_LIMIT_UNAVAILABLE');
  const r=await responseFor(f,req(),{READER_RATE_LIMITER:{limit:async()=>({success:false})}});assert.equal(r.headers.get('Retry-After'),'60');await assertCode(r,429,'RATE_LIMITED');
});
test('upstream access denial, rate limit, redirect and errors are not bypassed or retried',async()=>{
  for(const [status,want,code] of [[302,502,'UPSTREAM_REDIRECT'],[401,403,'UPSTREAM_DENIED'],[403,403,'UPSTREAM_DENIED'],[404,404,'UPSTREAM_NOT_FOUND'],[429,429,'UPSTREAM_RATE_LIMITED'],[503,502,'UPSTREAM_ERROR']]){
    let calls=0;const r=await responseFor(async()=>{calls++;return reply('error',status,{'Content-Type':'text/html',Location:'https://evil.invalid'});});assert.equal(calls,1);await assertCode(r,want,code);
  }
});
test('rejects non-HTML, unsupported encoding, oversized declared and streamed content',async()=>{
  await assertCode(await responseFor(async()=>reply('no',200,{'Content-Type':'application/json'})),502,'INVALID_SOURCE_RESPONSE');
  await assertCode(await responseFor(async()=>reply('no',200,{'Content-Type':'text/html; charset=gbk'})),502,'INVALID_SOURCE_RESPONSE');
  await assertCode(await responseFor(async()=>reply('no',200,{'Content-Type':'text/html','Content-Length':String(MAX_HTML_BYTES+1)})),413,'SOURCE_TOO_LARGE');
  await assertCode(await responseFor(async()=>reply('x'.repeat(MAX_HTML_BYTES+1))),413,'SOURCE_TOO_LARGE');
  await assertCode(await responseFor(async()=>reply(new Uint8Array([0xf0,0xff]))),502,'INVALID_SOURCE_RESPONSE');
});
test('network timeout, unavailable server and invalid article return explicit errors',async()=>{
  await assertCode(await responseFor(async (_url,{signal})=>new Promise((_,reject)=>signal.addEventListener('abort',()=>reject(new Error('abort')),{once:true})),req(),goodEnv,{timeoutMs:10}),504,'UPSTREAM_TIMEOUT');
  await assertCode(await responseFor(async()=>{throw new Error('network offline');}),502,'UPSTREAM_ERROR');
  await assertCode(await responseFor(async()=>reply('<html><h1>generic error</h1></html>')),422,'PARSE_FAILED');
});
for(const [id,title,count] of [['1156010','煅龙骨',27],['1155719','炒白术',32],['300936','茯苓',36]]){
  const path=process.env[`DAYI_FIXTURE_${id}`];
  test(`real fixture through API ${id}`,{skip:!path},async()=>{
    const src=`https://m.dayi.org.cn/cmedical/${id}`;
    const r=await responseFor(async url=>{assert.equal(url,src);return reply(readFileSync(path,'utf8'));},req(src));
    assert.equal(r.status,200);const d=await r.json();assert.equal(d.title,title);assert.equal(d.sections.flatMap(s=>s.fields).length,count);
  });
}
