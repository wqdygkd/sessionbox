// 本文件由 `pnpm tools:sync` 生成，请勿手改。
// 内容取自 packaging.config.json（include / order）；要改工具清单就改那份配置再重新生成。
// 主进程后端注册表：每个工具后端的 initialize / dispose。

import { interceptorBackend } from '../tools/interceptor/backend/index.ts'
import { offlinePackBackend } from '../tools/offline-pack/backend/index.ts'
import { outlookRegisterBackend } from '../tools/outlook-register/backend/index.ts'
import { pikpakGetBackend } from '../tools/pikpak-get/backend/index.ts'
import { skillManagerBackend } from '../tools/skill-manager/backend/index.ts'
import { treeaseEditorBackend } from '../tools/treease-editor/backend/index.ts'
import { twebCacheBackend } from '../tools/tweb-cache/backend/index.ts'
import { workbuddy2apiPanelBackend } from '../tools/workbuddy2api-panel/backend/index.ts'
import { wxpEnhancerBackend } from '../tools/wxp-enhancer/backend/index.ts'
import { yunshuUninstallBackend } from '../tools/yunshu-uninstall/backend/index.ts'

export const toolBackends = [interceptorBackend, treeaseEditorBackend, wxpEnhancerBackend, offlinePackBackend, outlookRegisterBackend, pikpakGetBackend, skillManagerBackend, twebCacheBackend, workbuddy2apiPanelBackend, yunshuUninstallBackend] as const
