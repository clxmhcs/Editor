import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DayiParseError, MAX_HTML_BYTES, parseDayiArticle } from '../reader/src/dayi-parser.mjs';

// Synthetic content only. No third-party article text is stored in the repository.
const long = (label, html, id = '') => `<div class="public-container"><div class="single-container"${id ? ` id="${id}"` : ''}>${label === null ? '' : `<div class="title-line"><div class="first-line"><div class="title"><div class="icon"></div><p>${label}</p></div></div></div>`}<div><div class="item-content _long-field-content">${html}</div></div></div></div>`;
const short = (label, text, id = 'demo') => `<div class="item-container" id="${id}"><div class="item-title-container">${Array.from(label).map(c=>`<span>${c}</span>`).join('')}</div><span class="item-content">${text}</span></div>`;
const shorts = (...items) => `<div class="public-container"><div class="short-container">${items.join('')}</div></div>`;
const article = (sections, extras = '') => `<!doctype html><html><head><title>虚构测试资料</title></head><body>
<nav>站点导航</nav><div class="detail-top-card"><div class="card-sick-name"><h1>测试药材</h1></div><div class="audit-container"><div class="project-title">测试审核单位</div><div class="audit-doctor-bar">测试审核者</div></div></div>
<div id="tab-container"><div class="van-tabs"><div class="van-tabs__wrap">${sections.map(s=>`<h2 class="van-tab__text">${s.title}</h2>`).join('')}</div><div class="van-tabs__content"><div class="van-tabs__track">${sections.map((s,i)=>`<div class="van-tab__pane-wrapper${i?' van-tab__pane-wrapper--inactive':''}"${i?' aria-hidden="true"':''}><div class="van-tab__pane"><div class="long-container">${s.groups.join('')}</div></div></div>`).join('')}</div></div></div></div>
<div class="time article-module-container-padding">更新日期：2026-01-02</div><div id="catalogueList">目录内容</div><div id="wx-btn">推广内容</div><div class="van-overlay">弹窗内容</div><div class="ad-content"><h1>广告标题</h1>广告内容</div>${extras}</body></html>`;
const base = () => [
  { title:'概述', groups:[long(null,'<p>第一段测试资料。</p>\n<p>第二段测试资料。</p>'), shorts(short('中文名称','测试药材','chineseName'),short('性味归经','示例 &amp; 数据','remark'))] },
  { title:'功效作用', groups:[long('测试功能','<p>资料甲。</p><p>资料乙。<br>资料丙。</p>','functions')] },
];
const fields = r => r.sections.flatMap(s=>s.fields);
const errorCode = (fn, code) => assert.throws(fn, e=>e instanceof DayiParseError && e.code===code);

test('preserves section order, hidden tabs, audit metadata, short labels and entities',()=>{
  const r=parseDayiArticle(article(base()));
  assert.equal(r.title,'测试药材');
  assert.equal(r.audit,'测试审核单位\n测试审核者');
  assert.equal(r.updatedAt,'更新日期：2026-01-02');
  assert.deepEqual(r.sections.map(s=>s.title),['概述','功效作用']);
  assert.deepEqual(fields(r).map(f=>f.label),['概述','中文名称','性味归经','测试功能']);
  assert.equal(fields(r)[0].text,'第一段测试资料。\n第二段测试资料。');
  assert.equal(fields(r)[2].text,'示例 & 数据');
  assert.equal(fields(r)[3].text,'资料甲。\n资料乙。\n资料丙。');
  assert.equal(fields(r)[3].id,'functions');
});
test('accepts new sections and fields rather than hard-coding their number or labels',()=>{
  const s=base(); s.push({title:'附加资料',groups:[long('未知但有效标题','<p>有效文本</p>')]});
  const r=parseDayiArticle(article(s));
  assert.equal(r.sections[2].fields[0].label,'未知但有效标题');
  assert.equal(r.sections[2].fields[0].text,'有效文本');
});
test('does not retain advertisements, script, iframe, overlay, hidden or navigation content',()=>{
  const s=base(); s[1].groups=[long('测试功能',`<p>正<span class="adsbygoogle">广告甲</span>文</p><p>继续<span data-ad-slot="7">广告乙</span><a href="https://example.invalid">保留链接文字</a></p><div class="ad-banner">广告丙</div><div id="ad-slot-123">广告丁</div><div role="dialog">广告戊</div><div style="display: none !important;">广告己</div><div hidden>广告庚</div><span aria-hidden="true">广告辛</span><script>alert('危险脚本')</script><noscript>无脚本广告</noscript><style>.x{content:'样式广告'}</style><iframe src="https://example.invalid">框架广告</iframe><img src="https://example.invalid/track" alt="图片广告"><svg><text>矢量广告</text></svg><button>按钮广告</button><div class="van-overlay">弹窗广告</div><p>结尾</p>` )];
  const r=parseDayiArticle(article(s,'<div class="recommendations"><div class="single-container"><div class="_long-field-content">推荐广告</div></div></div>'));
  const all=JSON.stringify(r);
  assert.equal(fields(r)[3].text,'正文\n继续保留链接文字\n结尾');
  for(const bad of ['广告','危险脚本','example.invalid','弹窗内容','目录内容','站点导航','推广内容'])assert.ok(!all.includes(bad),bad);
});
test('reconstructs ordered and unordered list markers, line breaks and visible inline text',()=>{
  const s=base(); s[1].groups=[long('测试功能','<p>前置<b>重点</b>。</p><ol start="3"><li>甲</li><li value="7"><p>乙</p></li></ol><ul><li>丙</li></ul><p>后置<br>末尾</p>')];
  assert.equal(fields(parseDayiArticle(article(s)))[3].text,'前置重点。\n3. 甲\n7. 乙\n• 丙\n后置\n末尾');
});
test('rejects empty, non-HTML, oversized and non-detail responses',()=>{
  errorCode(()=>parseDayiArticle(''),'INVALID_HTML');
  errorCode(()=>parseDayiArticle(null),'INVALID_HTML');
  errorCode(()=>parseDayiArticle('x'.repeat(MAX_HTML_BYTES+1)),'HTML_TOO_LARGE');
  errorCode(()=>parseDayiArticle('<h1>错误页</h1>'),'UNEXPECTED_STRUCTURE');
});
test('rejects missing primary container, duplicate article title and mismatch of tabs',()=>{
  const body=article(base());
  errorCode(()=>parseDayiArticle(body.replace('id="tab-container"','id="unknown"')),'UNEXPECTED_STRUCTURE');
  errorCode(()=>parseDayiArticle(body.replace('</body>','<div class="card-sick-name"><h1>重复</h1></div></body>')),'UNEXPECTED_STRUCTURE');
  errorCode(()=>parseDayiArticle(body.replace('<h2 class="van-tab__text">功效作用</h2>','')),'UNEXPECTED_STRUCTURE');
});
test('rejects blank field and changed grouping rather than silently producing partial data',()=>{
  const s=base(); s[1].groups=[long('测试功能','<p> </p>')];
  errorCode(()=>parseDayiArticle(article(s)),'EMPTY_FIELD');
  errorCode(()=>parseDayiArticle(article(base()).replace('class="single-container"','class="unknown-container"')),'UNEXPECTED_STRUCTURE');
  const stray=article(base()).replace('<div class="long-container">','<div class="long-container"><div class="_long-field-content">未识别字段</div>');
  errorCode(()=>parseDayiArticle(stray),'UNEXPECTED_STRUCTURE');
});
test('rejects missing core section even if another valid group exists',()=>{
  const s=base();s[1].title='其他资料';
  errorCode(()=>parseDayiArticle(article(s)),'UNEXPECTED_STRUCTURE');
});
test('does not parse HTML nested inside text entities; output is plain text only',()=>{
  const s=base();s[1].groups=[long('测试功能','<p>&lt;span&gt;普通字符&lt;/span&gt;</p>')];
  assert.equal(fields(parseDayiArticle(article(s)))[3].text,'<span>普通字符</span>');
});

// Optional, locally supplied, lawfully obtained test inputs. Do not commit article HTML.
for (const [id, title, counts] of [ ['1156010','煅龙骨',[7,6,6,3,2,3]], ['1155719','炒白术',[8,7,6,3,2,6]], ['300936','茯苓',[6,8,7,3,4,8]] ]) {
  const path=process.env[`DAYI_FIXTURE_${id}`];
  test(`real HTML fixture ${id} (${title})`,{skip:!path},()=>{
    const result=parseDayiArticle(readFileSync(path,'utf8'));
    assert.equal(result.title,title);
    assert.deepEqual(result.sections.map(s=>s.fields.length),counts);
    assert.ok(result.audit);
    assert.ok(fields(result).every(f=>f.label && f.text));
  });
}
