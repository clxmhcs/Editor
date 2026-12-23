// Usage from the repository root: node Tests/HerbEditorSelfTests.cjs
// Mock GitHub and a minimal DOM; never sends a real network request.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const vm = require("node:vm");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const source = fs.readFileSync(path.join(root,"docs/herbs-editor.html"),"utf8");
// Synthetic records only; the public repository must never contain private herb data.
const fields=["alias","compatibility","contraindication","createdAt","efficacy","indications","medicinalPart","meridian","name","natureFlavor","updatedAt","usageDosage"];
const fixture=["测试条目甲","测试条目乙"].map(name=>Object.fromEntries(fields.map(key=>[key,key==="name"?name:key==="createdAt"||key==="updatedAt"?"2026-01-01T00:00:00Z":""])));
const data=process.env.HERBS_FIXTURE?fs.readFileSync(process.env.HERBS_FIXTURE,"utf8"):JSON.stringify(fixture,null,2).replace(/^(\s*"[^"\n]+"):/gm,"$1 :")+"\n";
const seed = JSON.parse(data);
const code = source.match(/<script>([\s\S]*?)<\/script>/)[1];
class Element {
  constructor(tag="div"){this.tagName=tag;this.value="";this.textContent="";this.children=[];this.dataset={};this.attributes={};this.events={};this.hidden=false;this.disabled=false;this.style={};this.clientHeight=46;this.offsetHeight=48;this.charsPerLine=20;}
  get scrollHeight(){return 20+26*this.value.split("\n").reduce((count,line)=>count+Math.max(1,Math.ceil([...line].length/this.charsPerLine)),0);}
  addEventListener(type,fn){this.events[type]=fn;}
  append(...nodes){this.children.push(...nodes);}
  replaceChildren(...nodes){this.children=nodes;}
  querySelectorAll(tag){return this.children.flatMap(child=>[...(child.tagName===tag?[child]:[]),...child.querySelectorAll(tag)]);}
  setAttribute(k,v){this.attributes[k]=v;}
  focus(){}
  scrollIntoView(){}
}
const elements=Object.fromEntries([...source.matchAll(/\bid="([^"]+)"/g)].map(m=>[m[1],new Element()]));
elements.authSlot.append(elements.tokenForm);
let remote=data,sha="a".repeat(40),puts=0,rejectAuthOnce=false,confirmResponses=[],confirmMessages=[];
const api="https://api.github.com/repos/clxmhcs/zhongyaocai-ios/contents/Resources/herbs.json";
const context=vm.createContext({
  document:{getElementById:id=>elements[id],createElement:tag=>new Element(tag)},
  window:{events:{},addEventListener(type,fn){this.events[type]=fn},matchMedia(){return {matches:false}},getComputedStyle(){return {lineHeight:"26px",paddingTop:"10px",paddingBottom:"10px"}}},
  console, TextEncoder, TextDecoder, atob, btoa, confirm:message=>{confirmMessages.push(message);return confirmResponses.length?confirmResponses.shift():true},
  fetch:async (url,options)=>{
    assert.equal(options.headers.Authorization,"Bearer fake-test-only-token");
    assert.equal(options.credentials,"omit");assert.equal(options.redirect,"error");
    assert.ok(url===api||url===api+"?ref=main");
    if(!elements.authSlot.hidden){assert.equal(elements.token.value,"fake-test-only-token");assert.equal(elements.credentialUsername.value,"HerbEditor");}
    if(rejectAuthOnce){rejectAuthOnce=false;return {ok:false,status:401};}
    if(options.method==="PUT"){
      puts++;const body=JSON.parse(options.body);assert.equal(body.branch,"main");assert.equal(body.sha,sha);assert.match(body.message,/更新中药材资料/);
      remote=Buffer.from(body.content,"base64").toString("utf8");sha="b".repeat(40);
      return {ok:true,json:async()=>({content:{path:"Resources/herbs.json",sha},commit:{sha:"c".repeat(40)}})};
    }
    return {ok:true,json:async()=>({type:"file",path:"Resources/herbs.json",sha,encoding:"base64",content:Buffer.from(remote).toString("base64")})};
  }
});
const run=expression=>vm.runInContext(expression,context);
(async()=>{
  run(code);
  assert.ok(elements.save.disabled);
  assert.match(source,/<form id="tokenForm"[^>]*method="post"[^>]*autocomplete="on"/);
  assert.match(source,/<input type="text" id="credentialUsername" name="username" value="HerbEditor" autocomplete="username" hidden>/);
  assert.match(source,/<input type="password" id="token" name="password"[^>]*autocomplete="current-password"/);
  assert.match(source,/<button id="connect"[^>]*type="submit"/);
  assert.match(source,/form-action 'none'/);
  assert.ok(!code.includes("localStorage")&&!code.includes("sessionStorage"));
  assert.equal(elements.authSlot.hidden,false);
  assert.equal(elements.connectedControls.hidden,true);
  let prevented=0;
  const submit=()=>elements.tokenForm.events.submit({preventDefault(){prevented++}});
  rejectAuthOnce=true;elements.token.value="fake-test-only-token";await submit();
  assert.equal(prevented,1);assert.equal(elements.authSlot.hidden,false);assert.equal(elements.token.value,"");assert.equal(run("accessToken"),"");assert.ok(elements.save.disabled);
  elements.token.value="fake-test-only-token";await submit();
  assert.equal(prevented,2);assert.equal(elements.count.textContent,String(seed.length));assert.equal(elements.token.value,"");
  assert.equal(elements.authSlot.hidden,true);assert.equal(elements.authSlot.children.length,0);assert.equal(elements.connectedControls.hidden,false);
  console.log("PASS: native-form semantics, intercepted POST, verified login removes form, failed login keeps form");
  assert.equal(run("stringify(buildSubmission())"),data,"existing JSON must round-trip exactly");
  assert.equal(run("validate(buildSubmission()).length"),0);assert.ok(elements.save.disabled);
  console.log("PASS: load fixture schema and exact UTF-8 serialization roundtrip");
  // Both confirmations must be accepted before any draft deletion can occur.
  confirmMessages=[];confirmResponses=[false];run("remove()");
  assert.equal(confirmMessages.length,1);assert.match(confirmMessages[0],/第 1\/2 次确认/);assert.equal(elements.count.textContent,String(seed.length));assert.ok(elements.save.disabled);
  confirmMessages=[];confirmResponses=[true,false];run("remove()");
  assert.equal(confirmMessages.length,2);assert.match(confirmMessages[1],/第 2\/2 次确认/);assert.equal(elements.count.textContent,String(seed.length));assert.ok(elements.save.disabled);assert.equal(puts,0);
  confirmMessages=[];confirmResponses=[true,true];run("remove()");
  assert.equal(confirmMessages.length,2);assert.equal(elements.count.textContent,String(seed.length-1));assert.equal(run("changes().deleted"),1);assert.ok(!elements.save.disabled);assert.equal(puts,0);
  run("revert()");assert.equal(elements.count.textContent,String(seed.length));assert.ok(elements.save.disabled);
  console.log("PASS: first or second cancellation preserves record; two confirmations create only a draft deletion");
  run("add()");
  for(const field of ["natureFlavor","meridian","usageDosage","efficacy","indications","contraindication"]){
    context.field=field;
    assert.equal(run("controls[field].rows"),1);
    assert.equal(run("controls[field].className"),"auto-grow");
    assert.equal(run("controls[field].style.height"),"49px");
    run('controls[field].value="模拟第一行\\n模拟第二行";controls[field].events.input()');
    assert.equal(run("controls[field].style.height"),"75px");
    run('controls[field].value="测试文本测试文本测试文本";controls[field].charsPerLine=5;window.events.resize()');
    assert.equal(run("controls[field].style.height"),"101px");
    run('controls[field].value="";controls[field].events.input()');
    assert.equal(run("controls[field].style.height"),"49px");
  }
  assert.equal(run("controls.compatibility.rows"),1);
  assert.equal(run("controls.compatibility.className"),"auto-grow auto-grow-capped");
  assert.equal(run("controls.compatibility.style.height"),"49px");
  run('controls.compatibility.value=Array(4).fill("测试").join("\\n");controls.compatibility.events.input()');
  assert.equal(run("controls.compatibility.style.height"),"127px");
  run('controls.compatibility.value=Array(8).fill("测试").join("\\n");controls.compatibility.events.input()');
  assert.equal(run("controls.compatibility.style.height"),"230px");
  run('controls.compatibility.value=Array(12).fill("测试").join("\\n");controls.compatibility.scrollTop=52;controls.compatibility.events.input()');
  assert.equal(run("controls.compatibility.style.height"),"230px");
  assert.equal(run("controls.compatibility.style.overflowY"),"auto");
  assert.equal(run("controls.compatibility.scrollTop"),52);
  run('controls.compatibility.value="";controls.compatibility.events.input()');
  assert.equal(run("controls.compatibility.style.height"),"49px");
  for(const field of ["medicinalPart"]){
    context.field=field;assert.equal(run("controls[field].className"),undefined);assert.equal(run("controls[field].style.height"),undefined);
    assert.equal(run("controls[field].rows"),field==="medicinalPart"?3:4);
  }
  run("remove()");assert.ok(elements.save.disabled);
  console.log("PASS: six fields auto-grow and compatibility grows to a maximum of eight lines with scrolling");
  const first=seed[0];
  run("add()");context.duplicate=" "+first.name+" ";run("controls.name.value=duplicate;controls.name.events.input()");
  await run("save()");assert.equal(puts,0);assert.ok(elements.errors.children.some(el=>el.textContent.includes("重复")));
  run("remove()");assert.ok(elements.save.disabled);
  console.log("PASS: add/delete unsaved entry and normalized duplicate check");
  run("select(rows[0].id)");run('controls.alias.value="模拟测试，仅在内存中";controls.alias.events.input()');
  sha="d".repeat(40);await run("save()");assert.equal(puts,0);assert.match(elements.message.textContent,/未覆盖远程文件/);assert.equal(run("selectedRow().data.alias"),"模拟测试，仅在内存中");
  sha="a".repeat(40);await run("save()");assert.equal(puts,1);assert.match(elements.message.textContent,/已确认 main/);
  const written=JSON.parse(remote);assert.equal(written.length,seed.length);
  assert.equal(written[0].alias,"模拟测试，仅在内存中");assert.equal(written[0].createdAt,seed[0].createdAt);
  assert.deepEqual({...written[0],alias:seed[0].alias,updatedAt:seed[0].updatedAt},seed[0]);
  assert.deepEqual(written.slice(1),seed.slice(1));assert.ok(elements.save.disabled);
  assert.equal(elements.commitLink.href,"https://github.com/clxmhcs/zhongyaocai-ios/commit/"+"c".repeat(40));
  console.log("PASS: stale SHA blocks write; single record edit preserves other data; verifies new SHA");
  run('add();controls.name.value="模拟新增项";controls.name.events.input()');
  const newEntry=run('buildSubmission("2026-12-23T00:00:00Z").at(-1)');
  assert.equal(newEntry.createdAt,"2026-12-23T00:00:00Z");assert.equal(newEntry.updatedAt,newEntry.createdAt);assert.equal(Object.keys(newEntry).length,12);
  run("revert()");assert.equal(elements.count.textContent,String(seed.length));assert.ok(elements.save.disabled);
  run("E.disconnect.events.click()");assert.equal(elements.count.textContent,"0");assert.equal(run("accessToken"),"");assert.equal(run("controls.name.value"),"");assert.ok(elements.save.disabled);assert.equal(elements.authSlot.hidden,false);assert.equal(elements.authSlot.children[0],elements.tokenForm);assert.equal(elements.connectedControls.hidden,true);assert.equal(elements.token.value,"");
  console.log("PASS: new row timestamps, revert, disconnect clears data");
})().catch(e=>{console.error(e);process.exitCode=1});
