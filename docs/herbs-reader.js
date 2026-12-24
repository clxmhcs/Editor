'use strict';
(() => {
  const $ = id => document.getElementById(id);
  const form=$('readerForm'), input=$('sourceUrl'), readButton=$('readButton'), status=$('readStatus'), result=$('result'), fieldsRoot=$('sections'), copyStatus=$('copyStatus');
  let article=null, busy=false, toastTimer=null;
  const sourceOrigin='https://m.dayi.org.cn';
  function canonicalSource(value) {
    let u; try {u=new URL(value.trim());} catch {return null;}
    const id=/^\/cmedical\/([1-9][0-9]{0,11})\/?$/u.exec(u.pathname);
    return u.origin===sourceOrigin&&!u.username&&!u.password&&id?`${sourceOrigin}/cmedical/${id[1]}`:null;
  }
  function apiEndpoint() {
    try {
      const u=new URL(window.HERBS_READER_CONFIG?.apiUrl || '');
      const local=['localhost','127.0.0.1'].includes(u.hostname);
      const worker=u.protocol==='https:'&&u.hostname.endsWith('.workers.dev')&&!u.port;
      if(u.username||u.password||u.search||u.hash||u.pathname!=='/api/read'||(!worker&&!(u.protocol==='http:'&&local)))return null;
      return u;
    } catch {return null;}
  }
  function message(text,error=false) {status.textContent=text;status.classList.toggle('error',error);}
  function showToast(text) {clearTimeout(toastTimer);copyStatus.textContent=text;copyStatus.hidden=false;toastTimer=setTimeout(()=>{copyStatus.hidden=true;},1800);}
  function setMeta(el,text) {el.textContent=text||'';el.hidden=!text;}
  function el(tag, className='', text='') {const n=document.createElement(tag);if(className)n.className=className;n.textContent=text;return n;}
  function copyButton(label, text) {const b=el('button','copy-button',label);b.type='button';b.addEventListener('click',()=>copyText(text));return b;}
  async function copyText(text) {
    if(!text)return;
    try {if(navigator.clipboard?.writeText){await navigator.clipboard.writeText(text);showToast('已复制');return;}} catch {}
    // Older browsers or permission-denied Clipboard API: synchronous selection
    // fallback. It may be denied on iOS; the displayed text remains selectable.
    const prev=document.activeElement, t=el('textarea','clipboard-fallback');t.value=text;t.readOnly=true;t.setAttribute('aria-hidden','true');t.setAttribute('tabindex','-1');document.body.append(t);
    let copied=false;
    try {t.focus({preventScroll:true});t.select();t.setSelectionRange(0,t.value.length);copied=document.execCommand('copy');} catch {} finally {t.remove();if(prev instanceof HTMLElement)prev.focus({preventScroll:true});}
    showToast(copied?'已复制':'复制失败，请长按正文手动复制');
  }
  function sectionText(s) {return [s.title,...s.fields.map(f=>`${f.label}\n${f.text}`)].join('\n\n');}
  function validate(data,expectedUrl) {
    if(!data||data.ok!==true||data.sourceUrl!==expectedUrl||typeof data.title!=='string'||!data.title.trim()||typeof data.audit!=='string'||typeof data.updatedAt!=='string'||!Array.isArray(data.sections)||!data.sections.length||data.sections.length>24)return false;
    if(!data.sections.every(s=>s&&typeof s.title==='string'&&s.title.trim()&&Array.isArray(s.fields)&&s.fields.length&&s.fields.every(f=>f&&typeof f.label==='string'&&f.label.trim()&&typeof f.text==='string'&&f.text.trim())))return false;
    return data.sections.some(s=>s.title==='概述')&&data.sections.some(s=>s.title==='功效作用');
  }
  function render(data) {
    // All source content is inserted as text only; no innerHTML, external images,
    // iframe, source script or source-link markup is interpreted.
    $('herbTitle').textContent=data.title;
    setMeta($('audit'),data.audit);setMeta($('updatedAt'),data.updatedAt);
    $('sourceLink').href=data.sourceUrl;
    const fragment=document.createDocumentFragment();
    for(const s of data.sections){
      const section=el('section','section'), header=el('div','section-title-row');
      header.append(el('h3','',s.title),copyButton('复制栏目',sectionText(s)));section.append(header);
      for(const f of s.fields){
        const field=el('div','field'), top=el('div','field-title-row');
        top.append(el('h4','',f.label),copyButton('复制',f.text));field.append(top,el('div','field-text',f.text));section.append(field);
      }
      fragment.append(section);
    }
    fieldsRoot.replaceChildren(fragment);article=data;result.hidden=false;
  }
  $('copyAll').addEventListener('click',()=>{if(article)copyText([article.title,...[article.audit,article.updatedAt].filter(Boolean),...article.sections.map(sectionText),article.sourceUrl].join('\n\n'));});
  const endpoint=apiEndpoint();
  if(!endpoint){readButton.disabled=true;message('读取服务尚未部署，暂时无法读取网页。',true);}
  form.addEventListener('submit',async e=>{
    e.preventDefault();if(busy||!endpoint)return;
    const source=canonicalSource(input.value);
    if(!source){article=null;result.hidden=true;fieldsRoot.replaceChildren();message('仅支持 https://m.dayi.org.cn/cmedical/数字 的药材详情页。',true);return;}
    busy=true;readButton.disabled=true;readButton.textContent='读取中';article=null;result.hidden=true;fieldsRoot.replaceChildren();message('正在读取网页…');
    const url=new URL(endpoint);url.searchParams.set('url',source);
    const controller=new AbortController();const timer=setTimeout(()=>controller.abort(),18000);
    try {
      const res=await fetch(url,{method:'GET',headers:{Accept:'application/json'},credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
      let data;try{data=await res.json();}catch{throw new Error('读取服务未返回有效资料。');}
      if(!res.ok||data?.ok!==true){message(typeof data?.error?.message==='string'?data.error.message:'读取失败，请稍后再试。',true);return;}
      if(!validate(data,source)){message('读取结果结构异常，未显示可能不完整的资料。',true);return;}
      render(data);message('读取完成');
    } catch(e){message(controller.signal.aborted?'读取超时，请稍后再试。':(e instanceof TypeError?'无法连接读取服务，请检查网络后重试。':e.message||'读取失败，请稍后再试。'),true);}
    finally{clearTimeout(timer);busy=false;readButton.disabled=false;readButton.textContent='读取';}
  });
})();
