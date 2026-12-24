import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
const require=createRequire(new URL('../reader/package.json',import.meta.url));
const {JSDOM}=require('jsdom');
const html=readFileSync(new URL('../docs/herbs-reader.html',import.meta.url),'utf8');
const configScript=readFileSync(new URL('../docs/herbs-reader-config.js',import.meta.url),'utf8');
const script=readFileSync(new URL('../docs/herbs-reader.js',import.meta.url),'utf8');
const source='https://m.dayi.org.cn/cmedical/123';
const data={ok:true,sourceUrl:source,title:'虚构药材',audit:'测试审核信息',updatedAt:'2026-01-01',sections:[{title:'概述',fields:[{label:'概述',text:'测试段落\n下一行'}]},{title:'功效作用',fields:[{label:'虚构字段',text:'<img src=x onerror=alert(1)> & 原文'}]}]};
function setup(t,{configured=true,fetchImpl=async()=>new Response(JSON.stringify(data),{status:200})}={}){
  const dom=new JSDOM(html,{url:'https://clxmhcs.github.io/Editor/herbs-reader.html',runScripts:'outside-only'});
  t.after(()=>dom.window.close());const w=dom.window, d=w.document, calls=[], clipboard=[];
  w.eval(configScript);
  if(configured)w.HERBS_READER_CONFIG={apiUrl:'https://reader.example.workers.dev/api/read'};
  w.fetch=async(...args)=>{calls.push(args);return fetchImpl(...args);};
  Object.defineProperty(w.navigator,'clipboard',{value:{writeText:async value=>clipboard.push(value)},configurable:true});
  w.eval(script);
  return {w,d,calls,clipboard,$:id=>d.getElementById(id),submit(value){d.getElementById('sourceUrl').value=value;d.getElementById('readerForm').dispatchEvent(new w.Event('submit',{cancelable:true}));}};
}
async function waitFor(predicate){for(let i=0;i<60;i++){if(predicate())return;await new Promise(r=>setTimeout(r,5));}assert.fail('Timed out waiting for page state');}

test('unconfigured reader remains safely disabled and does not request the network',async t=>{
  const p=setup(t,{configured:false});assert.equal(p.$('readButton').disabled,true);assert.match(p.$('readStatus').textContent,/尚未部署/);p.submit(source);assert.equal(p.calls.length,0);
});
test('configured page makes one credential-free request and renders source as selectable text',async t=>{
  const p=setup(t);p.submit(`${source}?from=share`);await waitFor(()=>!p.$('result').hidden);
  assert.equal(p.calls.length,1);const [url,request]=p.calls[0];assert.equal(String(url),`https://reader.example.workers.dev/api/read?url=${encodeURIComponent(source)}`);assert.equal(request.credentials,'omit');assert.equal(request.redirect,'error');assert.equal(p.$('herbTitle').textContent,data.title);assert.equal(p.$('sourceLink').href,source);assert.equal(p.d.querySelectorAll('.section').length,2);assert.equal(p.d.querySelectorAll('.field').length,2);assert.equal(p.d.querySelectorAll('img').length,0);assert.equal(p.d.querySelectorAll('.field-text')[1].textContent,data.sections[1].fields[0].text);assert.equal(p.$('readButton').disabled,false);
});
test('copies exact field text, ordered section content and full article with source',async t=>{
  const p=setup(t);p.submit(source);await waitFor(()=>!p.$('result').hidden);
  p.d.querySelectorAll('.field .copy-button')[0].click();await waitFor(()=>p.clipboard.length===1);assert.equal(p.clipboard[0],'测试段落\n下一行');
  p.d.querySelectorAll('.section-title-row .copy-button')[1].click();await waitFor(()=>p.clipboard.length===2);assert.equal(p.clipboard[1],'功效作用\n\n虚构字段\n<img src=x onerror=alert(1)> & 原文');
  p.$('copyAll').click();await waitFor(()=>p.clipboard.length===3);assert.ok(p.clipboard[2].startsWith('虚构药材'));assert.ok(p.clipboard[2].endsWith(source));assert.equal(p.$('copyStatus').textContent,'已复制');
});
test('invalid source is rejected locally without fetching and prior result is cleared',async t=>{
  const p=setup(t);p.submit(source);await waitFor(()=>!p.$('result').hidden);p.submit('https://evil.invalid/cmedical/123');assert.equal(p.calls.length,1);assert.equal(p.$('result').hidden,true);assert.equal(p.$('sections').childNodes.length,0);assert.match(p.$('readStatus').textContent,/仅支持/);
});
test('API failure and malformed success never reveal incomplete article and allow retry',async t=>{
  let n=0;const p=setup(t,{fetchImpl:async()=>{n++;return n===1?new Response(JSON.stringify({ok:false,error:{message:'目标网页不存在'}}),{status:404}):new Response(JSON.stringify({...data,sourceUrl:'https://evil.invalid'}),{status:200});}});
  p.submit(source);await waitFor(()=>!p.$('readButton').disabled);assert.equal(p.$('result').hidden,true);assert.match(p.$('readStatus').textContent,/不存在/);
  p.submit(source);await waitFor(()=>!p.$('readButton').disabled);assert.equal(p.$('result').hidden,true);assert.match(p.$('readStatus').textContent,/结构异常/);
});
test('a second submit while busy does not start a duplicate request',async t=>{
  let resolve;const p=setup(t,{fetchImpl:()=>new Promise(r=>resolve=r)});p.submit(source);p.submit(source);assert.equal(p.calls.length,1);assert.equal(p.$('readButton').disabled,true);resolve(new Response(JSON.stringify(data),{status:200}));await waitFor(()=>!p.$('result').hidden);assert.equal(p.calls.length,1);assert.equal(p.$('readButton').disabled,false);
});
