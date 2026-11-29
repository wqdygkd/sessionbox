# vendor/ — 第三方源码（本地克隆，不入库）

本目录只放**我们不拥有、也不打包进主工程源码树**的第三方项目。它整体被 `.gitignore` 忽略
（只保留本文件），因此新机器 / CI 上默认**不存在**——引用方都必须能在缺失时优雅降级。

> 约定：第三方代码**不进** `tools/`、`shared/`、`backend/`、`renderer/`。需要能力就**移植**到
> `tools/<id>/backend/` 并在文件头注明来源（例：`tools/pikpak-get/backend/engine/pipeline.ts`
> 写「TS 移植自 PikpakGet 的 pipeline.py」）。移植后本目录只是**参照与构建输入**，不是运行时依赖。

## 清单

| 目录 | 上游 | 固定 commit | 我们与它的关系 |
| --- | --- | --- | --- |
| `tweb/` | `git@github.com:wqdygkd/tweb.git`（`morethanwords/tweb` 的 fork） | `9608c2c47` | **构建期依赖**：`tweb/dist` + `tweb/public` 被 `tweb-cache` 托管成站点；且**含我们自己的代码** |
| `treease/` | `git@github.com:wqdygkd/treaase.git`（`loggerhead/treease` 的 fork） | `f74dace` | **构建期依赖**：`apps/web/build` 被 `treease-editor` 托管成站点；**未修改任何文件**（零补丁构建） |
| `PikpakGet/` | `https://github.com/YJBeetle/PikpakGet.git` | `e3d6be2` | 只读参照 + 独立 CLI 兜底；引擎已移植为 TS |
| `OutlookRegister/` | `https://github.com/LainsNL/OutlookRegister.git` | `aa676d9` | 只读参照（反向工程资料），代码零引用 |

**不是 git submodule**：仓库里没有 `.gitmodules`，这三个是各自独立的 clone。刻意如此——`tweb` 在
CI 上可以完全缺失（`scripts/after-pack.mjs` 会 warn 后继续出走），做成 submodule 会把可选的构建
输入变成必选，还会让 CI 去拉一个带 `node_modules` 的大仓库。

**本地实况（2026-11-28 搬运时核对）**：三个 clone 都不是干净工作区，`git status` 分别是
`tweb` 12 项（`M`/`A`，见下节）、`PikpakGet` 11 项（`M`/`A`，含新增 `pikpakget/locking.py`／
`tests/test_locking.py`）、`OutlookRegister` 5 项（`Results/*.txt`、`config.json` 改动 +
`__pycache__/`、`Results/.onecdn_cache/` 未跟踪，属运行产物）。注意 `docs/pikpak-get.md` 写的
「不修改其任何文件」与本地实况不符——`PikpakGet` 里的改动要么推回 fork，要么明确标成移植来源差异。

`treease` 例外：工作区**干净**（我们零补丁），只有本地产物（`node_modules/`、`apps/web/build/`、
`apps/web/.svelte-kit/`、`packages/core/wasm/pkg/*.wasm`）不在上游版本库里。

## 消费者（改路径时同步这几处）

| 位置 | 用途 |
| --- | --- |
| `scripts/build-tweb.mjs` | `pnpm tweb:build` / `tweb:check` 的构建根 |
| `scripts/build-treease.mjs` | `pnpm treease:build` / `treease:check` 的构建根 |
| `scripts/after-pack.mjs` | 打包时把 tweb 的 `dist`+`public`、treease 的 `apps/web/build`（都跳过 `*.map`）复制到安装包 `resources/tweb` / `resources/treease` |
| `tools/tweb-cache/backend/services/site-service.ts` | 开发态读 `vendor/tweb`，打包态读 `resources/tweb` |
| `tools/treease-editor/backend/services/site-service.ts` | 开发态读 `vendor/treease/apps/web/build`，打包态读 `resources/treease` |
| `electron/main.ts` | 打包态探测 `resources/{tweb,treease}` 是否在，拼出 `--edt-bundled-sites` |
| `eslint.config.mjs` | `vendor` 整目录不进 lint（tweb 自带 oxlint） |

`electron/main.ts` 只在打包态读 `process.resourcesPath/*`，与源码位置无关。

## tweb：我们自己的代码在里面

`tweb` 不是只读参照，是 **fork**。下列文件是我们的（升级上游时必须重放）：

- `tweb/src/helpers/edt/**` — 页面侧归档客户端（`api` / `archive` / `statusStore` / `bridge` /
  `archivedMedia` / `ui/{badge,mediaBadge,menu}.ts`），契约见 [docs/tweb-cache.md](../docs/tweb-cache.md) §1
- `tweb/src/scss/partials/_edtCache.scss` — 角标与菜单样式
- 单点接线：`tweb/src/components/chat/bubbles.ts`（时间行 / 媒体气泡挂角标）、`tweb/src/lang.ts`

⚠️ **这些改动目前只存在于工作区**（12 处已 `git add` 未提交）。本机重装 / 误 `git checkout .`
会直接丢掉归档功能。请推回 fork：

```bash
cd vendor/tweb
git add -A && git commit -m "edt: archive client" && git push origin HEAD
```

然后回来更新上表的 commit 哈希。

## treease：零补丁的构建期依赖

`treease` 是 `loggerhead/treease` 的 fork（`wqdygkd/treaase`），**我们一行都没改**。它只提供
`treease-editor` 的内嵌产物，构建方式与 tweb 不同：

- 产物是 **静态 SPA**，开关是上游自带的环境变量 `TREEASE_E2E=true`（其 `svelte.config.js` 据此切到
  `adapter-static`，输出 `apps/web/build`）；workspace surface 仍是 `web`，所以走 browser host，
  不会去调 Tauri API。**改上游时优先保住这个零补丁前提**，不要引入我们自己的分支。
- **不要用上游的 `pnpm build`**：它会先跑 `wasm:bindgen:check` + `wasm:sync`（cargo / wasm-pack / zig）。
  站点构建只需要仓库里已有 `packages/core/wasm/pkg/core.wasm`。要更新 wasm（改了 `packages/core`
  之后）才需要 Rust 工具链：`cd vendor/treease && pnpm --dir apps/web wasm:sync`。
- `.node-version`（22.16.0）会让 nvm/fnm 的启动器弹「Node.js v22.16.0 is not installed. Install now?」
  把构建挂死。`scripts/build-treease.mjs` 会自己找真实 `node.exe`（≥22.18），也可用
  `EDT_TREEASE_NODE_HOME` 指定。
- 构建会 spawn 子进程（Vite 解析真实路径），**在受限沙箱里会 EPERM**：需要在普通 shell 里跑。

```bash
cd vendor/treease && pnpm install --frozen-lockfile --filter treease-web...   # 首次
pnpm treease:check   # 依赖 / wasm / 产物状态
pnpm treease:build   # vite build → vendor/treease/apps/web/build
```

本地不跟踪的目录（都在 vendor 里，整体被 .gitignore 覆盖）：`node_modules/`、`apps/web/build/`、
`apps/web/.svelte-kit/`、`packages/core/wasm/pkg/*.wasm`。缺 `build` 只影响 `treease-editor`
一个工具（工具页给 `pnpm treease:build` 提示，安装版则隐藏该工具）。

**许可**：Treease 是 source-available（Treease Community License v1.0），不是 OSI 开源。分发时必须
随附许可原文并让接收方受同一许可约束，商业营收 > USD 100,000 需许可方书面授权。我们把它落在
`tools/treease-editor/THIRD-PARTY-NOTICES.md`（入库、随包可查），原文不在 vendor 里复制第二份。

## 安装与构建

```bash
# tweb（需要满足其 engines 的 Node；脚本会自己找 fnm/corepack）
pnpm tweb:check     # 只看环境 / 依赖 / dist 是否落后于 src
pnpm tweb:build     # pnpm install（缺依赖时）+ vite build

# treease（见上节：零补丁静态 SPA）
pnpm treease:check
pnpm treease:build
```

`tweb` 的产物约定：`dist/` 只有 chunk，`public/` 才有 assets / wasm / 字体——两个根都要托管，
所以 `site-service.ts` 传了 `rootDir` + `extraRootDir`。`dist` 缺失只影响 `tweb-cache` 一个工具
（站点起不来，工具页给出 `pnpm tweb:build` 提示），不影响其它工具与整个构建。

`PikpakGet/` 与 `OutlookRegister/` 都是 Python 参照，**不参与本仓库任何构建与测试**；需要跑回归时
在各自目录按各自 README 装依赖（PikpakGet 原是 311 项 pytest）。

## 新增第三方项目时

1. clone 到 `vendor/<原项目名>/`（保持上游目录名，便于对照 commit）；
2. 在「清单」表补一行：上游 URL、固定 commit、我们与它的关系（构建输入 / 只读参照 / 运行时不可分发）；
3. 若它带来构建产物，接入 `after-pack.mjs` 并给工具定义标 `requiresBundledSite: true`；
   确实无法分发的才标 `devOnly: true`（安装版自动隐藏）；
4. **不要**把它写进 `packaging.config.json`（那是工具清单）、不要放 `extraResources`（CI 上目录缺失会让打包失败）。
