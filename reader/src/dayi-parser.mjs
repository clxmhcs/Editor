import { parse } from 'parse5';

// Parse only the public medicine-article structure. No HTML, script, href, image,
// stylesheet, or other remote resource is returned to the caller.
export const MAX_HTML_BYTES = 2 * 1024 * 1024;
export class DayiParseError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'DayiParseError';
    this.code = code;
  }
}
const fail = (code, message) => { throw new DayiParseError(code, message); };
const attrs = (n) => n?.attrs || [];
const attr = (n, name) => attrs(n).find((a) => a.name === name)?.value ?? null;
const tokens = (n) => (attr(n, 'class') || '').split(/\s+/u).filter(Boolean);
const hasClass = (n, name) => tokens(n).includes(name);
const elements = (n) => (n?.childNodes || []).filter((c) => Boolean(c.tagName));
const byClass = (name) => (n) => hasClass(n, name);
const byId = (id) => (n) => attr(n, 'id') === id;

const BLOCK_TAGS = new Set(['script','style','noscript','template','iframe','frame','object','embed','svg','canvas','video','audio','source','track','picture','img','input','button','select','textarea','form','nav','aside','header','footer']);
const BLOCK_MARKERS = new Set(['ad','ads','advert','advertisement','advertising','adsbygoogle','ad-content','ad-banner','ad-slot','ad-container','ad-wrapper','ad-overlay','ad-popup','sponsored','popup','pop-up','modal','overlay','van-overlay','van-popup','wx-btn','cataloguelist','shade','shadeleft','article-bottom-bar','recommendation','recommendations','related-content','full-button','more-container']);
const AD_TOKEN = /^(?:ad|ads|advert|advertisement|advertising)[-_](?:banner|slot|unit|wrapper|container|content|box|overlay|popup|sponsor|image|video)(?:[-_].*)?$/iu;

function blocked(n, insideField = false) {
  if (!n?.tagName) return false;
  if (BLOCK_TAGS.has(n.tagName)) return true;
  const marks = [...tokens(n), attr(n, 'id') || ''].map(s => s.toLowerCase());
  if (marks.some(s => BLOCK_MARKERS.has(s) || AD_TOKEN.test(s))) return true;
  if (attrs(n).some(a => /^data-ad(?:-|$)/iu.test(a.name) || a.name === 'data-advertisement')) return true;
  if (attr(n, 'role') === 'dialog' || attr(n, 'role') === 'alertdialog') return true;
  // Hidden tab panes are legitimate article content. Do not filter their visibility.
  // Within each extracted field, explicitly hidden auxiliary elements are excluded.
  if (insideField && (attr(n, 'hidden') !== null || attr(n, 'aria-hidden') === 'true' || /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\s*(?:!important\s*)?(?:;|$)/iu.test(attr(n, 'style') || ''))) return true;
  return false;
}

function descendants(n, predicate) {
  const found = [];
  const queue = [...elements(n)].reverse();
  while (queue.length) {
    const c = queue.pop();
    if (blocked(c)) continue;
    if (predicate(c)) found.push(c);
    const ch = elements(c);
    for (let i = ch.length - 1; i >= 0; i--) queue.push(ch[i]);
  }
  return found;
}
function one(nodes, context) {
  if (nodes.length !== 1) fail('UNEXPECTED_STRUCTURE', `${context}数量异常（${nodes.length}）`);
  return nodes[0];
}
function pick(n, predicate, context) {
  return one(descendants(n, predicate), context);
}
function direct(n, predicate) {
  return elements(n).filter(c => !blocked(c) && predicate(c));
}

// HTML visual whitespace collapses inside lines. Paragraphs, explicit <br> and
// list item boundaries are preserved. Entity decoding is handled by parse5.
const BLOCK_LINE = new Set(['p','div','section','article','blockquote','h1','h2','h3','h4','h5','h6','dl','dt','dd','table','tr','pre','li']);
function normalizeText(s) {
  return s.split('\n').map(line => line.replace(/[\t\r\f \u00a0]+/gu, ' ').trim())
    .join('\n').replace(/\n{3,}/gu, '\n\n').trim();
}
function textOf(node, initialDepth = 0) {
  const out = [];
  const nl = () => {
    while (out.length && /^[ \t]+$/u.test(out[out.length - 1])) out.pop();
    if (out.length && out[out.length - 1] !== '\n') out.push('\n');
  };
  function walk(n, depth = 0) {
    if (depth > 128) fail('UNEXPECTED_STRUCTURE', '正文标签嵌套过深');
    if (n.nodeName === '#text') {
      out.push(n.value.replace(/[\t\r\n\f \u00a0]+/gu, ' '));
      return;
    }
    if (blocked(n, true)) return;
    const tag = n.tagName;
    if (tag === 'br') { out.push('\n'); return; }
    if (tag === 'ol' || tag === 'ul') {
      nl();
      const items = elements(n).filter(c => c.tagName === 'li' && !blocked(c, true));
      const reversed = attr(n, 'reversed') !== null;
      const num = (v) => /^-?\d+$/u.test(v || '') && Number.isSafeInteger(Number(v)) ? Number(v) : null;
      let i = num(attr(n, 'start')) ?? (reversed ? items.length : 1);
      for (const li of items) {
        i = num(attr(li, 'value')) ?? i;
        const body = textOf(li, depth + 1);
        if (body) { out.push(`${tag === 'ol' ? `${i}.` : '•'} ${body}`); nl(); }
        i += reversed ? -1 : 1;
      }
      return;
    }
    if (BLOCK_LINE.has(tag)) nl();
    for (const c of n.childNodes || []) walk(c, depth + 1);
    if (tag === 'td' || tag === 'th') out.push(' ');
    if (BLOCK_LINE.has(tag)) nl();
  }
  walk(node, initialDepth);
  return normalizeText(out.join(''));
}
function requiredText(n, context) {
  const value = textOf(n);
  if (!value) fail('EMPTY_FIELD', `${context}为空`);
  return value;
}
function field(label, node, id = null) {
  return { label, text: requiredText(node, label), ...(id ? { id } : {}) };
}
function shortFields(container) {
  return direct(container, byClass('item-container')).map(item => {
    const labelNode = one(direct(item, byClass('item-title-container')), '简短资料标题');
    const chars = direct(labelNode, n => n.tagName === 'span');
    const label = chars.length ? chars.map(textOf).join('').replace(/\s+/gu, '') : textOf(labelNode);
    if (!label) fail('EMPTY_FIELD', '简短资料标题为空');
    const content = one(direct(item, byClass('item-content')), label);
    return field(label, content, attr(item, 'id'));
  });
}
function longField(container, sectionTitle) {
  const titleLines = direct(container, byClass('title-line'));
  if (titleLines.length > 1) fail('UNEXPECTED_STRUCTURE','详细资料标题重复');
  let label = sectionTitle;
  if (titleLines.length === 1) {
    const title = pick(titleLines[0], byClass('title'), '详细资料标题');
    label = requiredText(title, '详细资料标题');
  } else if (sectionTitle !== '概述') {
    fail('UNEXPECTED_STRUCTURE','非概述栏目缺少资料标题');
  }
  const body = pick(container, byClass('_long-field-content'), label);
  return field(label, body, attr(container, 'id'));
}

/** Return only structured plain text; preserve actual section order, even for inactive tabs. */
export function parseDayiArticle(html) {
  if (typeof html !== 'string' || html.trim().length === 0) fail('INVALID_HTML','响应为空或非文本');
  if (new TextEncoder().encode(html).length > MAX_HTML_BYTES) fail('HTML_TOO_LARGE','网页超过大小限制');
  const doc = parse(html, { scriptingEnabled: false });
  const card = pick(doc, byClass('card-sick-name'), '药材名称容器');
  const title = requiredText(pick(card, n => n.tagName === 'h1', '药材名称'), '药材名称');
  const tabRoot = pick(doc, byId('tab-container'), '药材正文容器');
  const tabHeads = descendants(tabRoot, n => n.tagName === 'h2' && hasClass(n, 'van-tab__text'));
  const track = pick(tabRoot, byClass('van-tabs__track'), '正文栏目轨道');
  const wrappers = direct(track, byClass('van-tab__pane-wrapper'));
  const panes = wrappers.map(w => one(direct(w, byClass('van-tab__pane')), '正文栏目面板'));
  if (!tabHeads.length || tabHeads.length !== panes.length || panes.length > 24) fail('UNEXPECTED_STRUCTURE', '栏目标题与正文数量不一致');

  const sections = panes.map((pane, index) => {
    const sectionTitle = requiredText(tabHeads[index], '一级栏目标题');
    const content = one(direct(pane, byClass('long-container')), `${sectionTitle}内容容器`);
    const groups = direct(content, byClass('public-container'));
    if (!groups.length) fail('EMPTY_FIELD', `${sectionTitle}无可识别资料`);
    const fields = groups.flatMap(group => {
      const recognized = direct(group, n => hasClass(n, 'single-container') || hasClass(n, 'short-container'));
      const item = one(recognized, `${sectionTitle}资料分组`);
      if (hasClass(item, 'single-container')) return [longField(item, sectionTitle)];
      const data = shortFields(item);
      if (!data.length) fail('EMPTY_FIELD', '简短资料分组为空');
      return data;
    });
    // Catch structural drift where a known field exists but is no longer inside
    // a recognized group; do not silently return an incomplete medical entry.
    const knownLong = descendants(content, byClass('_long-field-content')).length;
    const knownShort = descendants(content, byClass('short-container'))
      .reduce((count, node) => count + descendants(node, byClass('item-container')).length, 0);
    if (fields.length !== knownLong + knownShort) fail('UNEXPECTED_STRUCTURE', `${sectionTitle}资料项未完整识别`);
    return { title: sectionTitle, fields };
  });
  if (!sections.some(s => s.title === '概述') || !sections.some(s => s.title === '功效作用')) {
    fail('UNEXPECTED_STRUCTURE','缺少药材详情页的核心栏目');
  }
  const auditNodes = descendants(doc, byClass('audit-container'));
  if (auditNodes.length > 1) fail('UNEXPECTED_STRUCTURE','审核信息容器重复');
  const audit = auditNodes.length ? textOf(auditNodes[0]) : '';
  const dateNodes = descendants(doc, n => hasClass(n, 'time') && hasClass(n, 'article-module-container-padding'));
  const dates = dateNodes.flatMap(n => (textOf(n).match(/(?:更新日期|更新时间)\s*[:：]\s*\d{4}[-年]\d{1,2}[-月]\d{1,2}日?/gu) || []));
  return { title, audit, updatedAt: dates[0] || '', sections };
}
