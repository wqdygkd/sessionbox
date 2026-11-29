// 本文件由 `pnpm tools:sync` 生成，请勿手改。
// 内容取自 packaging.config.json（include / order）；要改工具清单就改那份配置再重新生成。
// preload 命名空间表：决定 window 上暴露哪些 API 与通道白名单。

import type { IpcChannels } from '../shared/ipc-validation.ts'
import { INTERCEPTOR_IPC_CHANNELS } from '../tools/interceptor/backend/ipc/channels.ts'
import { OFFLINE_PACK_IPC_CHANNELS } from '../tools/offline-pack/backend/ipc/channels.ts'
import { OUTLOOK_REGISTER_IPC_CHANNELS } from '../tools/outlook-register/backend/ipc/channels.ts'
import { PIKPAK_GET_IPC_CHANNELS } from '../tools/pikpak-get/backend/ipc/channels.ts'
import { SKILL_MANAGER_IPC_CHANNELS } from '../tools/skill-manager/backend/ipc/channels.ts'
import { TREEASE_EDITOR_IPC_CHANNELS } from '../tools/treease-editor/backend/ipc/channels.ts'
import { TWEB_CACHE_IPC_CHANNELS } from '../tools/tweb-cache/backend/ipc/channels.ts'
import { WB2API_PANEL_IPC_CHANNELS } from '../tools/workbuddy2api-panel/backend/ipc/channels.ts'
import { WXP_ENHANCER_IPC_CHANNELS } from '../tools/wxp-enhancer/backend/ipc/channels.ts'
import { YUNSHU_UNINSTALL_IPC_CHANNELS } from '../tools/yunshu-uninstall/backend/ipc/channels.ts'

export interface GeneratedIpcNamespace {
  /** 渲染层 window 上暴露的对象名（preload contextBridge） */
  preloadNamespace: string
  /** 该命名空间允许 invoke / on 的通道白名单 */
  channels: IpcChannels
}

export const toolIpcNamespaces: GeneratedIpcNamespace[] = [
  { preloadNamespace: 'interceptor', channels: INTERCEPTOR_IPC_CHANNELS },
  { preloadNamespace: 'treeaseEditor', channels: TREEASE_EDITOR_IPC_CHANNELS },
  { preloadNamespace: 'wxpEnhancer', channels: WXP_ENHANCER_IPC_CHANNELS },
  { preloadNamespace: 'offlinePack', channels: OFFLINE_PACK_IPC_CHANNELS },
  { preloadNamespace: 'outlookRegister', channels: OUTLOOK_REGISTER_IPC_CHANNELS },
  { preloadNamespace: 'pikpakGet', channels: PIKPAK_GET_IPC_CHANNELS },
  { preloadNamespace: 'skillManager', channels: SKILL_MANAGER_IPC_CHANNELS },
  { preloadNamespace: 'twebCache', channels: TWEB_CACHE_IPC_CHANNELS },
  { preloadNamespace: 'workbuddy2apiPanel', channels: WB2API_PANEL_IPC_CHANNELS },
  { preloadNamespace: 'yunshuUninstall', channels: YUNSHU_UNINSTALL_IPC_CHANNELS },
]
