import { parseDayiArticle, DayiParseError, MAX_HTML_BYTES } from './dayi-parser.mjs';

const DEFAULT_ORIGIN = 'https://clxmhcs.github.io';
const SOURCE_ORIGIN = 'https://m.dayi.org.cn';
const API_PATH = '/api/read';
const TIMEOUT_MS = 12000;
const MAX_URL_LENGTH = 4096;
class ApiError extends Error {
  constructor(status, code, message) { super(message); this.status=status; this.code=code; }
}
const fail = (status, code, message) => { throw new ApiError(status, code, message); };

// Canonicalize one explicitly supported public medicine-detail URL. Never fetch
// the user's raw URL, follow redirects, forward incoming headers or credentials.
export function canonicalDayiUrl(input) {
  if (typeof input !== 'string' || !input.trim() || input.length > MAX_URL_LENGTH) fail(400,'INVALID_URL','请输入有效的药材详情网址。');
  let url;
  try { url = new URL(input.trim()); } catch { fail(400,'INVALID_URL','请输入有效的药材详情网址。'); }
  const match = /^\/cmedical\/([1-9][0-9]{0,11})\/?$/u.exec(url.pathname);
  if (url.origin !== SOURCE_ORIGIN || url.username || url.password || !match) {
    fail(400,'UNSUPPORTED_URL','仅支持中国医药信息查询平台 m.dayi.org.cn/cmedical/数字 的 HTTPS 药材详情页。');
  }
  return `${SOURCE_ORIGIN}/cmedical/${match[1]}`;
}

function responseHeaders(origin) {
  const h = new Headers({ 'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','Vary':'Origin' });
  if (origin) h.set('Access-Control-Allow-Origin',origin);
  return h;
}
function json(status, body, origin, extra = {}) {
  const h=responseHeaders(origin);
  for (const [k,v] of Object.entries(extra)) h.set(k,v);
  return new Response(JSON.stringify(body),{status,headers:h});
}
function errorResponse(e, origin) {
  if (e instanceof ApiError) return json(e.status,{ok:false,error:{code:e.code,message:e.message}},origin,e.status===429?{'Retry-After':'60'}:{});
  if (e instanceof DayiParseError) return json(422,{ok:false,error:{code:'PARSE_FAILED',message:'网页资料结构不符合预期，未返回可能不完整的内容。'}},origin);
  return json(500,{ok:false,error:{code:'INTERNAL_ERROR',message:'读取服务暂时不可用，请稍后再试。'}},origin);
}
function allowedOrigin(request, env) {
  const origin = request.headers.get('Origin');
  const configured = String(env.ALLOWED_ORIGINS || DEFAULT_ORIGIN).split(',').map(s=>s.trim()).filter(Boolean);
  return origin && origin !== 'null' && configured.includes(origin) ? origin : null;
}
async function readUtf8(response) {
  const type = response.headers.get('Content-Type') || '';
  if (!/^text\/html(?:\s*;|\s*$)/iu.test(type)) fail(502,'INVALID_SOURCE_RESPONSE','目标网站没有返回 HTML 网页。');
  const charSet = /charset\s*=\s*["']?([^\s;"']+)/iu.exec(type)?.[1];
  if (charSet && !/^utf-?8$/iu.test(charSet)) fail(502,'INVALID_SOURCE_RESPONSE','网页字符编码不受支持。');
  const advertised = response.headers.get('Content-Length');
  if (advertised !== null && Number(advertised) > MAX_HTML_BYTES) fail(413,'SOURCE_TOO_LARGE','目标网页超过读取大小限制。');
  if (!response.body) fail(502,'EMPTY_SOURCE','目标网站未返回正文。');
  const reader=response.body.getReader();
  const decoder=new TextDecoder('utf-8',{fatal:true});
  let size=0, text='';
  try {
    while(true){
      const {done,value}=await reader.read();
      if(done)break;
      size += value.byteLength;
      if(size>MAX_HTML_BYTES)fail(413,'SOURCE_TOO_LARGE','目标网页超过读取大小限制。');
      try { text+=decoder.decode(value,{stream:true}); } catch { fail(502,'INVALID_SOURCE_RESPONSE','网页字符编码无法解析。'); }
    }
    try { text+=decoder.decode(); } catch { fail(502,'INVALID_SOURCE_RESPONSE','网页字符编码无法解析。'); }
  } catch (e) {
    void reader.cancel().catch(()=>{});
    throw e;
  } finally { reader.releaseLock(); }
  return text;
}

export function createReaderHandler({fetchImpl=globalThis.fetch, timeoutMs=TIMEOUT_MS}={}) {
  return async function handle(request, env={}) {
    const origin=allowedOrigin(request,env);
    if(!origin)return json(403,{ok:false,error:{code:'ORIGIN_NOT_ALLOWED',message:'此读取接口仅供指定编辑器网站使用。'}},null);
    try {
      const apiUrl=new URL(request.url);
      if(apiUrl.pathname!==API_PATH)fail(404,'NOT_FOUND','读取接口不存在。');
      if(request.method==='OPTIONS') {
        if(request.headers.get('Access-Control-Request-Method')!=='GET' || request.headers.get('Access-Control-Request-Headers')?.trim()) fail(400,'INVALID_PREFLIGHT','不支持此跨域请求。');
        const h=responseHeaders(origin);h.delete('Content-Type');h.set('Access-Control-Allow-Methods','GET, OPTIONS');h.set('Access-Control-Max-Age','600');
        return new Response(null,{status:204,headers:h});
      }
      if(request.method!=='GET')return json(405,{ok:false,error:{code:'METHOD_NOT_ALLOWED',message:'仅支持读取请求。'}},origin,{Allow:'GET, OPTIONS'});
      if(apiUrl.searchParams.getAll('url').length!==1 || [...apiUrl.searchParams.keys()].some(k=>k!=='url')) fail(400,'INVALID_URL','请输入一个药材详情网址。');
      const sourceUrl=canonicalDayiUrl(apiUrl.searchParams.get('url'));
      // Fail closed if the deployment forgot the shared, privacy-preserving cap.
      // Cloudflare rate limiting is approximate per location, not authentication.
      if(typeof env.READER_RATE_LIMITER?.limit!=='function')fail(503,'RATE_LIMIT_UNAVAILABLE','读取服务尚未完成配置。');
      let allowed;
      try { allowed=await env.READER_RATE_LIMITER.limit({key:'medicine-reader-global'}); }
      catch { fail(503,'RATE_LIMIT_UNAVAILABLE','读取服务暂时不可用，请稍后再试。'); }
      if(!allowed?.success)fail(429,'RATE_LIMITED','读取过于频繁，请一分钟后再试。');
      const controller=new AbortController();
      const timer=setTimeout(()=>controller.abort(),timeoutMs);
      let upstream;
      try {
        upstream=await fetchImpl(sourceUrl,{method:'GET',headers:{Accept:'text/html'},redirect:'manual',signal:controller.signal,credentials:'omit',cache:'no-store'});
        // Respect upstream access restrictions; no alternate endpoints, retries,
        // spoofed identities, or redirect following.
        if(upstream.status>=300&&upstream.status<400)fail(502,'UPSTREAM_REDIRECT','目标网站返回跳转，当前未读取跳转后的内容。');
        if(upstream.status===401||upstream.status===403)fail(403,'UPSTREAM_DENIED','目标网站拒绝访问，未读取内容。');
        if(upstream.status===404)fail(404,'UPSTREAM_NOT_FOUND','目标药材网页不存在或暂时不可访问。');
        if(upstream.status===429)fail(429,'UPSTREAM_RATE_LIMITED','目标网站限制了请求频率，请稍后再试。');
        if(!upstream.ok)fail(502,'UPSTREAM_ERROR','目标网站暂时无法正常返回网页。');
        const html=await readUtf8(upstream);
        const article=parseDayiArticle(html);
        return json(200,{ok:true,sourceUrl,...article},origin);
      } catch(e) {
        if(controller.signal.aborted)fail(504,'UPSTREAM_TIMEOUT','目标网页读取超时，请稍后重试。');
        if(e instanceof ApiError||e instanceof DayiParseError)throw e;
        fail(502,'UPSTREAM_ERROR','无法连接目标网站，请稍后重试。');
      } finally {
        clearTimeout(timer);
        if(upstream?.body&&!upstream.body.locked)void upstream.body.cancel().catch(()=>{});
      }
    } catch(e) { return errorResponse(e,origin); }
  };
}
export default {fetch:createReaderHandler()};
