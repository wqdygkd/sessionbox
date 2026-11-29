# everydaytool 代码评审与优化清单

> 生成方式：对仓库源码做**只读**评审（未改动任何代码）。
> 覆盖范围：平台后端/shared、offline-pack、workbuddy2api-panel、outlook-register、yunshu-uninstall、id-card-generator、treease-editor、外壳与页面、UI 组件库、skill-manager（部分）。
> **未覆盖**：interceptor、pikpak-get、tweb-cache、wxp-enhancer 四个工具（本轮子代理未返回有效结果，需另行评审）。
> 合计 **88 条**发现，每条含文件:行号、分类、严重度、问题、改法。

---

## 一、总览

| 范围 | 编号 | 条数 |
| --- | --- | --- |
| 平台后端与共享 | A | 11 |
| offline-pack | B | 11 |
| workbuddy2api-panel + outlook-register | C | 15 |
| yunshu-uninstall + id-card-generator + treease-editor | D | 12 |
| 外壳与页面 | E | 15 |
| UI 组件库 | F | 23 |
| skill-manager（部分） | G | 1 |

严重度分布：high 4 条 / medium 20 条 / low 64 条。

---

## 二、执行顺序建议

**第一批（真 bug / 行为或视觉静默失效，优先）**

1. `D1` — yunshu 清理结果误判「仍存在」（真 bug）
2. `E11` — confirm 关闭被当成「跳过敏感项」继续导出（真 bug）
3. `E12` — confirm/alert 的 `type` 语义色从未生效（真 bug）
4. `F9` / `F10` — UiPopover / UiDropdown 的 scoped 样式静默失效（真 bug）
5. `A1` — macOS 窗口 vibrancy 取值与规范不符

**第二批（规范违规，影响一致性 / 可维护性）**

6. `F21` — UiToaster 引入整套 shadcn/Tailwind + Radix 图标，与设计令牌不一致
7. `C1` — workbuddy2api-panel 声明了不该有的 `web` 目标
8. `C15` — 工具专属常量放在平台 `shared/webview.ts`
9. 多处字号 < 11px（`E5`、`E7`、`E10`、`F17`、`F18`、`F19`、`F20`）

**第三批（重复代码，收敛时不引入新抽象）**

10. `B1` — ChromeDownloader ≈ EdgeDownloader 合并
11. `A3`/`A4`/`A5`/`A9` — backend 遍历 / 目录同构副本
12. `C2`/`C3`/`C11`/`C12`/`C13` — workbuddy2api / outlook 重复
13. `D9` — `formatBytes` 全库 5 处重复

**第四批（死代码，直接删）**

14. 全部 dead-code 条目（见明细）

---

## 三、明细

### A. 平台后端与共享（11）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| A1 | `shared/appearance.ts:36` | standards/high | 代码返回 `vibrancy: 'fullscreen-ui'`，但本文件注释(L30)、AGENTS.md、DESIGN.md 都规定 macOS 用 `under-window` | 改为 `'under-window'` |
| A2 | `backend/utils/file-ops.ts:32` | dead-code/medium | `movePath` / `linkOrCopyTree` / `copyIfExists` 全仓库无调用 | 删除这三个导出 |
| A3 | `backend/utils/backup-service.ts:53-70` | duplication/medium | `walkFiles` 与 `listFiles` 两份几乎相同的递归目录遍历（同跳 symlink、同深度上限、同路径归一化） | 用 `walkFiles` 实现 `listFiles`，删掉独立递归 |
| A4 | `backend/utils/backup-service.ts:207-208` | duplication/medium | `createBackup` 里 owner 查找与后面 `entryIdOf`(L361) 逐字重复 | 改用 `entryIdOf(file.layer, file.relativePath)` |
| A5 | `backend/utils/data-root.ts:36-38` | duplication/medium | `assets-root.ts` 与 `data-root.ts` 三组同构副本（getUserDataFile / normalize / pending） | 让 assets-root 复用 data-root 的导出 |
| A6 | `backend/utils/session-data.ts:44-60` | dead-code/low | `getPartitionStoragePath` / `isSessionDataInDataDirectory` 无调用，`getSessionDataDirectory` 仅内部用 | 删除前两个，第三个收为模块私有 |
| A7 | `backend/utils/secret-box.ts:80-82` | dead-code/low | `openSecret` 零调用（调用方都用 `openSecretDetailed`） | 删除 |
| A8 | `backend/utils/backup-format.ts:42` | dead-code/low | `BackupArchiveHeader.needsPassword` 无任何读取 | 从接口与返回值删除，只留 `encrypted` |
| A9 | `backend/utils/data-migration.ts:47-78` | duplication/medium | `treeSignature` 与 `data-layout-upgrade.ts` 的 `measureSync` 同构目录体积测量 | `measureSync` 复用 `treeSignature().bytes` |
| A10 | `backend/utils/http-download.ts:25-29` | duplication/low | `ReadBodyOptions` 重复声明了 `HttpDownloadOptions` 的同名字段 | 改为 `Pick<HttpDownloadOptions, ...>` |
| A11 | `backend/utils/backup-service.ts:276` | optimization/low | `inspectBackup` 第一步整读备份包，加密无口令时只需头部 | 先读头部判断，确认需要时再整读 |

### B. offline-pack（11）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| B1 | `renderer/components/ChromeDownloader.vue:27-114` 与 `EdgeDownloader.vue` | duplication/high | 两组件约 110 行几乎逐行重复，只差通道/ID 提取/详情字段 | 合并为参数化组件，用 props 传通道与 ID 提取器 |
| B2 | `backend/services/chrome-service.ts:57-62` | dead-code/medium | `extractChromeId` 导出无人用，前端另有同款正则 | 删后端这份 |
| B3 | `backend/utils/decompress.ts:20-35` | dead-code/medium | `decompressLayer` / `sha256` 已无调用（生产走流式版） | 删除 |
| B4 | `backend/services/vscode-service.ts:8-30` | dead-code/low | `VsCodeInfo` / `extractVsCodeInfo` 无外部 consumer | 去掉 export |
| B5 | `backend/services/github-service.ts:94` | naming/medium | `toHttpError` 与 `utils/http.ts` 的 `toHttpError` 同名不同义 | 重命名如 `toGithubRateError` |
| B6 | `backend/ipc/handlers.ts:102-127` | duplication/medium | DOCKER_TAGS/PLATFORMS/MANIFEST 三个 handler 重复同段参数解析 | 文件内抽 `parseDockerArgs` 小函数 |
| B7 | `backend/utils/downloads.ts:174-185` | duplication/medium | 终态错误/取消 `emitProgress` 在 downloads.ts 与 docker-service.ts 逐字重复 | 抽 `emitTerminal` |
| B8 | `backend/utils/downloads.ts:139` | simplification/low | 绕过已有的 `registerActiveDownload` / `unregisterActiveDownload` 封装 | 改用封装 |
| B9 | `backend/services/chrome-service.ts:38-54` | duplication/low | `buildChromeDownloadUrl` 与 edge 版硬编码同一 `x` 参数；`131.0.0.0` 出现两处 | 提成模块内 const |
| B10 | `backend/services/docker-service.ts:324-349` | optimization/low | 镜像 config blob 下载 + JSON.parse 两次 | 复用第一次结果 |
| B11 | `renderer/components/HistorySection.vue:87-103` | duplication/medium | 自己再注册 `EVENT_PROGRESS` 监听，与 store 重复订阅 | 删裸订阅，用 store 状态驱动 |

### C. workbuddy2api-panel + outlook-register（15）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| C1 | `tools/workbuddy2api-panel/index.ts:11` | standards/medium | `supportedTargets` 含 `'web'`，但工具有 IPC，web 下全断 | 改 `['win','mac']` |
| C2 | `backend/services/config-service.ts:148` | duplication/medium | 默认 config 对象字面量 + 归一化尾部重复两份 | 合并为一份常量 |
| C3 | `backend/services/install-service.ts:249` | duplication/medium | `installFromGithub` 与 `applyUpdate` 的下载+进度/catch 块重复 | 文件内合并 |
| C4 | `backend/services/process-service.ts:22` | duplication/low | `pathExists` 与 config-service 重复实现 | 删一份 |
| C5 | `backend/services/process-service.ts:60` | simplification/low | `readdir` 用不必要的动态 import | 并入顶部静态 import |
| C6 | `backend/services/process-service.ts:95` | dead-code/low | `clearMacQuarantine(...).catch(()=>{})` 的 catch 永不触发（函数内部已吞错） | 去掉 catch |
| C7 | `backend/services/state-service.ts:68` | simplification/low | `resolveConfiguredPort(config) \|\| settings.port` 冗余 fallback + 重复读 settings | 去掉冗余 |
| C8 | `backend/store/settings-store.ts:9` | optimization/low | 调用工厂只为取默认端口，多余实例化 | 直接用 `WB2API_DEFAULT_PORT` |
| C9 | `backend/store/outlook-store.ts:431` | dead-code/low | `isOutlookDomainValue` 零引用，与 shared 的 `isOutlookDomain` 重复 | 删除 |
| C10 | `shared/outlook-register.ts:5` | dead-code/low | `OUTLOOK_REGISTER_TOOL_ID` 零引用 | 删除或实际使用 |
| C11 | `backend/store/outlook-store.ts:65` | duplication/low | 工具 id `'outlook-register'` 硬编码 3 处，未用常量 | 用常量替换 |
| C12 | `backend/store/outlook-store.ts:116` | duplication/low | `@hotmail.com` / `@outlook.com` 判定重复 4 次 | 收成一个局部纯函数 |
| C13 | `renderer/components/OutlookMailboxPanel.vue:98` | duplication/low | 姓名拼接 + 生日格式化在两组件重复 | 统一为一份格式化 |
| C14 | `shared/workbuddy2api-panel.ts:161` | duplication/low | 去 `v` 前缀逻辑与 `wb2apiVersionFromTag` 重复 | 复用后者 |
| C15 | `backend/services/guest-guards.ts:5` | standards/low | 工具专属 webview 分区常量放在平台 `shared/webview.ts` | 下放到各自 `tools/<id>/shared/` |

### D. yunshu-uninstall + id-card-generator + treease-editor（12）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| D1 | `renderer/pages/YunshuUninstallPage.vue:222` | structure/high | **bug**：`survivors` 未过滤 `exists`，服务/证书清理成功后仍被误判「仍存在」 | `filter(i => i.exists)` |
| D2 | `backend/services/cleanup.ts:117` | simplification/low | `ok ? 'done' : 'done'` 冗余三元 | 直接传 `'done'` |
| D3 | `shared/treease.ts:3` | dead-code/high | 4 个接口全仓库零引用（treease 只剩占位页） | 整文件删除 |
| D4 | `backend/services/scan.ts:279` | structure/medium | 证书 sha1 指纹塞在展示文本里，cleanup 用正则反解 | 加 `sha1?: string` 字段 |
| D5 | `backend/services/scan.ts:84` | duplication/low | `process.getuid?.() ?? 501` 重复 3 处 | 提为常量 |
| D6 | `backend/ipc/handlers.ts:15` | duplication/low | 同时 import 两个同值的 channels 常量 | 删掉一个 |
| D7 | `renderer/pages/IdCardGeneratorPage.vue:9` | duplication/low | 重复声明与 `area-hierarchy.ts` 相同的 `AreaNode` 接口 | 直接 import type |
| D8 | `renderer/pages/IdCardGeneratorPage.vue:64` | duplication/low | dateStart/dateEnd 两个 setter 重复日期解析 | 抽局部 `parseDateInput` |
| D9 | `shared/yunshu-uninstall.ts:98` | duplication/medium | `formatBytes` 与 offline-pack/tweb/Settings/SkillManager 共 5 处重复 | 收敛到平台 shared 纯函数 |
| D10 | `backend/services/scan.ts:162` | simplification/low | misses 里存的 kind 与 `FILE_TARGETS[index].kind` 冗余 | 只存 patternIndex |
| D11 | `backend/services/cleanup.ts:226` | optimization/low | 临时 `.sh` 脚本执行完不删除，持续累积 | finally 里 unlink |
| D12 | `index.ts:7` | naming/low | 用了不存在的 CSS 变量 `var(--text-muted)` | 改 `--color-text-tertiary` 或去掉 |

### E. 外壳与页面（15）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| E1 | `renderer/App.vue:142-146` | duplication/medium | pushTool 与 `HomePage.vue:51-55` 逐字重复（lastRoute 回退） | 收敛为单一实现 |
| E2 | `renderer/App.vue:31` | duplication/low | Mac UA 判定正则与 HomePage 的 isMac 重复 | 复用同一平台判定 |
| E3 | `renderer/App.vue:37-42` | structure/low | detectPlatform 冲突时优先 UA，而 preload 才是权威 | 改为 `fromPreload \|\| fromUA \|\| 'web'` |
| E4 | `renderer/App.vue:85-99` | over-abstraction/low | 单布尔 isFullscreen 用 modeClasses 数组 + 通用 watch 包装 | 直接 watch toggle class |
| E5 | `renderer/pages/HomePage.vue:493` | standards/low | kbd `font-size:10.5px` 低于最小 11px | 改 11px 或 `--font-size-xs` |
| E6 | `renderer/pages/SettingsPage.vue:853-861` | dead-code/low | `.sub-row` 样式块无对应模板元素 | 删除 |
| E7 | `renderer/pages/SettingsPage.vue:722` | standards/medium | `.index-label` 10px 违反最小字号 | 改 `--font-size-xs` |
| E8 | `renderer/pages/SettingsPage.vue:426-433` | duplication/low | 本地 formatBytes 与其它工具重复 | 收敛到 shared |
| E9 | `renderer/pages/SettingsPage.vue:118-424` | duplication/low | 十余个 async 操作重复 try/catch toast 样板 | 抽本地错误处理函数 |
| E10 | `renderer/shared/components/CommandPalette.vue:252` | standards/medium | kbd 10px 违反最小字号 | 改 `--font-size-xs` |
| E11 | `renderer/shared/feedback/useConfirm.ts:13` | dead-code/medium | **bug**：`distinguishCancelAndClose` 未实现，导出备份时点「关闭」被当成「跳过敏感项」继续 | 实现关闭/取消区分，或删除该选项并简化 catch |
| E12 | `renderer/shared/feedback/ConfirmHost.vue:11-24` | dead-code/medium | **bug**：`ConfirmOptions.type` 从未传给 UiMessageBox，语义色静默丢失 | 补 `:type="state.options.type"` |
| E13 | `renderer/shared/composables/useToolLauncher.ts:55-91` | dead-code/low | `resetToolOrder` / `LauncherTool` 无调用；`allTools`/`savedToolOrder` 仅内部用却导出 | 删死代码、改私有 |
| E14 | `renderer/shared/tool/tool-order.ts:16` | dead-code/low | `sortToolsByCreatedAt` 仅本文件内部调用却 export | 去 export |
| E15 | `renderer/shared/composables/useClipboard.ts:10` | naming/low | `useCopy` 是普通函数却叫 composable 名 | 改 `copyText` |

### F. UI 组件库（23）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| F1 | `UiAlert.vue:9` | dead-code/low | `closable` 声明了但从未渲染关闭按钮 | 删除 |
| F2 | `UiLink.vue:5` | dead-code/low | `underline` 从未被读取 | 删除 |
| F3 | `UiDialog.vue:9` | dead-code/low | `destroyOnClose` 仅「保 API 兼容」无效果 | 删除 |
| F4 | `UiDialog.vue:12` | dead-code/low | `appendToBody` 无效果（恒 teleport 到目标） | 删除 |
| F5 | `UiButton.vue:19` | dead-code/medium | `nativeType` 传 submit/reset 被静默忽略（模板恒写 type="button"） | 删或 `:type="nativeType"` |
| F6 | `UiMessageBox.vue:10` | dead-code/medium | `type` 属性从未使用，无任何语义色/图标 | 删或实现语义样式 |
| F7 | `UiCopyButton.vue:10` | dead-code/low | `type` 的 success/warning/info 三值无对应样式 | 删三值或补齐样式 |
| F8 | `UiEmpty.vue:29` | naming/low | `icon` 用 string + `as any` 绕过 IconName 约束 | 类型改 IconName |
| F9 | `UiPopover.vue:34` | standards/medium | **bug**：scoped class 写在 teleport 的 PopoverContent 上，边框/底色/阴影静默失效 | 仿 UiTooltip 内层元素，或 `:global(...)` |
| F10 | `UiDropdown.vue:32` | standards/medium | **bug**：同上，DropdownMenuContent scoped 样式失效 | 同上 |
| F11 | `UiDialog.vue:40` | structure/low | 未 `inheritAttrs:false` 却 `v-bind="$attrs"`，监听器可能重复触发 | 二选一 |
| F12 | `workspace/ToolSurface.vue:36` | dead-code/low | `backdrop-filter: var(--glass-raised)` 解析为 none | 删除 |
| F13 | `UiPanel.vue:48` | dead-code/low | 同上 | 删除 |
| F14 | `UiListCard.vue:35` | dead-code/low | 同上 | 删除 |
| F15 | `UiToolbar.vue:73` | dead-code/low | 同上，且注释与实际不符 | 删除并改注释 |
| F16 | `workspace/ToolSideInspector.vue:213` | dead-code/low | 同上 | 删除 |
| F17 | `UiCollapseItem.vue:34` | standards/low | 折叠箭头用文字「▾」而非 UiIcon | 改 `chevronDown` |
| F18 | `UiCollapseItem.vue:72` | standards/low | 11px 硬编码未用令牌 | 改 `--font-size-xs` |
| F19 | `UiCheckbox.vue:61` | standards/low | 勾选符 10px 违规；圆角无令牌 | 改 SVG 或 ≥11px；用 `--radius-xs` |
| F20 | `UiTable.vue:344` | standards/low | 排序箭头「▲」9px | 改 UiIcon |
| F21 | `UiToaster.vue:14` | standards/medium | 用 shadcn/Tailwind 变量 + Radix 图标 + 工具类，与设计令牌/UiIcon 不一致 | 换 DESIGN 令牌 + UiIcon |
| F22 | `UiMenuHorizontal.vue:88` | standards/low | 分段槽用自定义 color-mix，fill 角色应直接用 `--color-fill` | 改 `--color-fill` |
| F23 | `workspace/WorkspaceSpine.vue:85` | duplication/low | transition 手写与 `--transition-fast` 重复 | 改用令牌 |

### G. skill-manager（部分，1）

| ID | 位置 | 分类/严重度 | 问题 | 改法 |
| --- | --- | --- | --- | --- |
| G1 | `backend/services/archive.ts:88,308` | duplication/medium | `extractTarGz`（buffer 版）+ `parseTar` + `gunzipSync` 只剩测试在用，生产走流式 `extractTarGzFile` | 删 buffer 版并改测试，或并入流式 |

---

## 四、注意事项

1. **不引入新抽象**：所有「重复代码」类的改法，都收敛为「同文件内小函数 / 复用已有导出 / 参数化现有组件」，不新建分层、不引入接口或依赖注入。
2. **不改变行为**：除标注为 bug 的条目（D1、E11、E12、F9、F10、F5、F6）外，其余改动均要求行为不变。
3. **生成文件**（`*.generated.ts`）不在本清单范围，改完注册相关的东西后记得跑 `pnpm tools:sync`。
4. **改 UI 前先读** `DESIGN.md` §3（令牌）、§13（布局基线）；改后端路径前先读 `AGENTS.md` 与 `docs/data-layers.md`。
5. 未覆盖的 4 个工具（interceptor / pikpak-get / tweb-cache / wxp-enhancer）建议用同样方式补一轮，再合并进本清单。
