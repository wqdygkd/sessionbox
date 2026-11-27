// 本文件由 `pnpm tools:sync` 生成，请勿手改。
// 内容取自 packaging.config.json（include / order）；要改工具清单就改那份配置再重新生成。
// 渲染层注册表：首页 / 左轨 / 路由共用。

import type { ToolDefinition } from '../shared/types/tool'
import idCardGenerator from '@tools/id-card-generator/index'
import interceptor from '@tools/interceptor/index'
import offlinePack from '@tools/offline-pack/index'
import outlookRegister from '@tools/outlook-register/index'
import pikpakGet from '@tools/pikpak-get/index'
import skillManager from '@tools/skill-manager/index'
import treeaseEditor from '@tools/treease-editor/index'
import twebCache from '@tools/tweb-cache/index'
import workbuddy2apiPanel from '@tools/workbuddy2api-panel/index'
import wxpEnhancer from '@tools/wxp-enhancer/index'
import yunshuUninstall from '@tools/yunshu-uninstall/index'

export const allToolRegistry: ToolDefinition[] = [interceptor, treeaseEditor, wxpEnhancer, idCardGenerator, offlinePack, outlookRegister, pikpakGet, skillManager, twebCache, workbuddy2apiPanel, yunshuUninstall]
