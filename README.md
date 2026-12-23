# Editor
独立的网页编辑器集合，仅公开静态编辑器源码，不公开私有仓库中的药材数据。

## 中药材资料编辑器

- 源码：[docs/herbs-editor.html](docs/herbs-editor.html)
- 页面（Pages 部署成功后）：https://clxmhcs.github.io/Editor/herbs-editor.html
- 数据目标：`clxmhcs/zhongyaocai-ios` 的 `main/Resources/herbs.json`。原仓库继续保持私有，不需要公开 App 源码或 JSON 数据。

### GitHub Pages 部署

打开 [Settings → Pages](https://github.com/clxmhcs/Editor/settings/pages)，选择 **Deploy from a branch**，分支为 `main`，目录为 `/docs`，然后保存。仅发布 `docs/` 内的静态页面。

### 使用

1. 在 GitHub 创建 Fine-grained personal access token，仅授权目标私有仓库 `clxmhcs/zhongyaocai-ios`，设置 Contents 权限为 Read and write，并设置有效期。不要给 Editor 仓库额外写入权限；Token 的实际权限为仓库级。
2. 在可信的在线编辑器页面输入 Token，点击“连接并读取”。Token 仅保留在当前页面内存中，网页不写入代码、网址、本地存储或仓库。登录区域采用标准 HTML 登录表单（凭据用户名为 `HerbEditor`），实际请求仍只发往 GitHub API；若浏览器提供原生密码保存提示，可由用户选择保存，以便下次自动填充。不同浏览器的密码管理机制和提示行为可能不同。
3. 搜索、新增、修改或删除药材；编辑只在页面内进行。点击“提交至 GitHub”并确认后才会写入目标 JSON。
4. 编辑器检查名称重复、必需字段及最新文件 SHA，冲突时保留未提交内容并拒绝覆盖。成功后可查看 Commit。
5. 完成后断开连接。iOS App 目前仍读取打包在本地的 JSON；在线更新需要独立实现。

### 自测

运行 `node Tests/HerbEditorSelfTests.cjs`，使用虚构数据与模拟 API，不访问真实 GitHub 或写入私有数据库。如果在本机持有已授权读取的 JSON，可通过 `HERBS_FIXTURE=/path/to/herbs.json` 指定本地测试数据；不要提交该数据文件。
