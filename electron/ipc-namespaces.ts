import type { IpcChannels } from '../shared/ipc-validation.ts'
import { EDT_APP_IPC_CHANNELS } from '../backend/ipc/channels.ts'
import { toolIpcNamespaces } from './ipc-namespaces.generated.ts'

export interface IpcNamespace {
  /** 渲染层 window 上暴露的对象名（preload contextBridge） */
  preloadNamespace: string
  /** 该命名空间允许 invoke / on 的通道白名单 */
  channels: IpcChannels
}

// 工具命名空间清单由 `pnpm tools:sync` 按 packaging.config.json 生成
// （./ipc-namespaces.generated.ts）；这里只维护平台自有的 edtApp，
// 并按「平台在前、工具在后」拼出 preload 注入顺序。
export const ipcNamespaces: IpcNamespace[] = [
  { preloadNamespace: 'edtApp', channels: EDT_APP_IPC_CHANNELS },
  ...toolIpcNamespaces,
]
