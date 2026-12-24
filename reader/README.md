# 药材网页资料提取器（阶段 4）

独立于 `docs/herbs-editor.html`。页面为 `docs/herbs-reader.html`；Worker 为 `reader/src/worker.mjs`。本阶段完成读取接口与页面代码，不修改现有编辑器、不读写药材数据库、不创建 Cloudflare 账户或部署 Worker。

## 解析与读取契约

`parseDayiArticle(html)` 接收已合法取得的目标药材详情 HTML，使用 parse5 静态解析。仅返回 `title`、`audit`、`updatedAt` 与按页面顺序排列的 `sections[]`（栏目 `title`、`fields[]` 字段 `label`、`text`、可选 `id`）。不执行或返回原始 HTML、脚本、媒体、外链、广告容器。不生成或补全缺失内容。

`GET /api/read?url=<encoded URL>` 提供 JSON 成功响应 `{ ok: true, sourceUrl, title, audit, updatedAt, sections }`，错误响应 `{ ok: false, error: { code, message } }`。

- 仅允许 `https://m.dayi.org.cn/cmedical/数字`，忽略分享参数和片段。请求重新构造为规范地址；禁止任意网站、凭据、非 HTTPS、任意端口及跳转，不传入 GitHub Token、Cookie、Authorization 或浏览器 Origin。上游拒绝访问时不重试、不绕过。
- 只允许配置好的编辑器 Origin（默认 `https://clxmhcs.github.io`）。CORS 不是身份认证；限流绑定必须存在，单个 Cloudflare 位置共享约 12 次/分钟的额度（不是全网严格限额）。不缓存正文。超时 12 秒，最大 HTML 2 MiB，限制 UTF-8 HTML 响应。
- 已知广告、弹窗、隐藏辅助元素、脚本、导航及媒体节点被排除；完全混在普通正文文本中、没有结构标记的广告可能无法自动识别。解析异常时不返回可能不完整的内容。
- 页面按栏目、字段展示纯文本，可长按选择、复制字段、栏目或全文，不解释源 HTML；使用 Clipboard API 并提供旧浏览器复制回退。实际 Safari 复制效果须实机测试。没有 Token 输入框。

## 本地测试、构建及后续部署

使用 Node.js ≥ 20.19：

```sh
cd reader
npm ci --ignore-scripts
npm test
npm run build:check
```

公开测试数据为虚构文本。可选真实 HTML 文件通过环境变量 `DAYI_FIXTURE_1156010`、`DAYI_FIXTURE_1155719`、`DAYI_FIXTURE_300936` 指向已授权的本地文件；未指定时跳过相应样本测试。请勿提交真实词条 HTML。页面逻辑测试使用模拟 DOM、网络和剪贴板，并非真实浏览器实机测试。

正式部署前，确认来源网站许可及 Cloudflare 账号中 `namespace_id` 未被其他限流绑定使用。按需运行 `npm run deploy`，验证 Worker 端点、来源网站可访问性、CORS 和限流后，才将实际 HTTPS `*.workers.dev/api/read` 地址写入 `docs/herbs-reader-config.js`；如改用自定义域名，应同步修改页面 CSP `connect-src` 和前端服务网址校验。当前配置为空，页面会提示服务尚未部署，读取按钮禁用。开发时本机可单独配置 `ALLOWED_ORIGINS` 和 localhost 测试端点，不要将本地配置提交为生产配置。

参考：Cloudflare Workers 的 [Rate Limiting](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/) 与 [Wrangler Configuration](https://developers.cloudflare.com/workers/wrangler/configuration/)。
