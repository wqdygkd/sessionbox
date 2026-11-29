# treease-editor

Treease 结构化文本编辑器（JSON / YAML / TOML / CSV，源码 + 树图同屏）。**编辑器本体不是本仓库代码**：
它跑的是上游官方 web 构建产物，本工具只负责产出、托管、承载与门控。

## 组成

| 位置 | 职责 |
| --- | --- |
| `index.ts` | 工具定义：`supportedTargets: ['win','mac']`、`requiresBundledSite` + `bundledSite: 'treease'` |
| `backend/store/site-store.ts` | 站点定位：产物在哪（开发态 `vendor/…/build` / 打包态 `resources/treease`）、兜底页判据 |
| `backend/site/site-semantics.ts` | 纯函数：MIME、URL→候选文件、缓存口径（无 Electron 依赖，可单测） |
| `backend/site/site-server.ts` | 静态服务器：固定 127.0.0.1 端口、Host 校验、SPA 兜底 |
| `backend/services/site-service.ts` | 起停（幂等，无引用计数） |
| `backend/services/download-bridge.ts` | 接住导出：`will-download` → 保存对话框 |
| `backend/ipc/{channels,handlers}.ts` | 三个窄通道：`site:info` / `site:start` / `site:stop` |
| `renderer/pages/TreeaseEditorPage.vue` | `ToolSurface` + `<webview>`；加载中 / 起不来 / 加载失败四种浮层互斥 |
| `renderer/ipc.ts` | 唯一 IPC helper 实例（namespace `treeaseEditor`） |
| `THIRD-PARTY-NOTICES.md` | 上游来源与许可原文（许可要求随分发附带） |

## 运行时链路

```
页面挂载 → site:start（幂等）→ 校验 <root>/index.html → 监听 127.0.0.1:34300
        → 返回 http://127.0.0.1:34300/ → <webview partition="persist:treease-editor">
页面卸载 → site:stop（停服务器，不留后台端口）
```

- **必须是 HTTP**：主进程 `will-attach-webview` 只放行 `http(s)`；编辑器要跑 Web Worker（Monaco、
  wasm 运行时）与 IndexedDB，两者都需要真实 origin。`file://` 会被拦或退化。
- **端口固定 34300**：origin 一变，编辑器界面设置（该 origin 的 IndexedDB）就作废。占用时直接报错而不是
  悄悄换端口——换端口等于换站点，比报错更难排查。
- **为什么不用远程站点 / 响应拦截**：旧实现是 webview 指 `https://treease.com/editor` 再改写响应体，
  站点一改版就崩；现在是本地产物 + 零网络 + 零拦截。

## 产物从哪来

```
vendor/treease（上游 clone，不入库）              # 见 vendor/README.md
  └─ packages/core/wasm/pkg/core.wasm            # wasm 产物（需要 Rust 工具链，非本仓库构建）
  └─ apps/web/build/                             # pnpm treease:build 的产出
       ├─ index.html                             # SPA 兜底页 / 入口壳：编辑器由它装配
       └─ _app/immutable/**                      # JS / CSS / wasm / worker，内容哈希
```

`pnpm treease:build`（`scripts/build-treease.mjs`）只跑 `vite build` 并设 `TREEASE_E2E=true`：上游
`svelte.config.js` 据此切到 `adapter-static`，而 workspace surface 仍是 web，所以产物走 browser host，
不去调 Tauri API —— **无需给上游打补丁**。

## 打包与门控

- `scripts/after-pack.mjs` 把 `vendor/treease/apps/web/build` 复制成安装包的 `resources/treease`
  （跳过 `*.map`；产物缺失只 warn，安装包照常产出）。
- `electron/main.ts` 探测 `resources/treease/index.html`，结果拼进 `--edt-bundled-sites=tweb,treease`；
  preload 暴露为 `edtRuntime.bundledSites`，`renderer/config/tools.ts` 据此在安装版隐藏缺站点的工具。
- `pnpm dist` 不会自动构建站点：打包机先跑 `pnpm treease:build`，否则安装版隐藏该工具。
- 不声明 `web`：网页预览没有 preload 也没有 `<webview>`，页面会提示而不是装死。

## 已知坑

- **内置的是 editor-only 变体，编辑器就在根路由 `/`**：本仓库的 `vendor/treease` 工作区做过裁剪（营销页
  `about` / `tutorial` / `changelog` / `privacy` / `terms` 与 `SiteHeader` / `SiteFooter` 已删，编辑器控制器
  移进 `apps/web/src/lib/editor/`），`src/routes` 只剩根 `+page.svelte`——**没有 `/editor` 路由**。
  入口路径因此是 `/`，写成 `/editor` 会命中壳的客户端兜底（空白 / 404 页）。
- **兜底页是 `index.html`，不是 `200.html`**：上游切 Cloudflare 后 `svelte.config.js` 是
  `adapterStatic({ fallback: 'index.html' })`，根页 `+page.ts` 的 `prerender = false` 于是 `index.html`
  就是那份 app shell——`hasTreeaseSite` / `after-pack` / `build-treease` 三处判据都只认它。
- **`index.html` 是 SvelteKit 的 SPA 壳**：靠浏览器 URL 动态装路由，服务器对无扩展名路径仍按
  `x` → `x.html` → `x/index.html` → `index.html` 依次回退。
- **wasm 必须 `application/wasm`**：MIME 错了 Chrome 拒绝流式实例化，白屏且只在控制台报错。
- **HTML 不能缓存**：按「实际服务的文件」判 `no-store`，按请求路径判会把 `/` 的壳缓存 1 小时。
- **导出要接对话框**：不在该分区挂 `will-download`，Chromium 会静默写进系统下载目录。
- 站点里带广告脚本（上游布局层），离线时请求失败属正常，不影响编辑器。
- `did-fail-load` 会因子帧与 ERR_ABORTED 触发，只认主帧真错误，否则会闪一下盖住好端端的编辑器。
- 构建会 spawn 子进程（Vite 解析真实路径）：在受限沙箱里会 `EPERM`，需要在普通 shell 里跑。

## 验收手法

```bash
pnpm treease:check        # 产物 / wasm / 依赖状态
pnpm treease:build        # 重建 vendor/treease/apps/web/build
pnpm dev                  # 打开工具：编辑器可编辑、图视图渲染、格式化/导出可用
pnpm test                 # 含 tools/treease-editor/tests/site-server.test.ts（3 条关键断言）
pnpm typecheck && pnpm lint && pnpm tools:check && pnpm data-layers:check
```

手工检查点：导出一次应弹保存对话框；把 `vendor/treease/apps/web/build` 改名后打开工具，应看到
「未找到站点产物 + 运行 pnpm treease:build」；关闭工具页后 34300 端口应释放。

## 数据落点

| 内容 | 层 |
| --- | --- |
| 编辑器界面设置（上游自己写 IndexedDB） | `session/Partitions/treease-editor/` |
| 构建产物 / 安装包内置站点 | 仓库 `vendor/treease/apps/web/build` / 安装包 `resources/treease`（都不是用户数据） |
