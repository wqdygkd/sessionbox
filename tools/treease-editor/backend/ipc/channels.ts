// treease-editor 的 IPC 通道（独立命名空间）：读状态 / 起站点 / 停站点。
// 编辑器本体跑在 webview 里，不经 IPC；这三个通道只服务页面生命周期。
export const TREEASE_EDITOR_IPC_CHANNELS = {
  SITE_INFO: 'treease-editor:site:info',
  SITE_START: 'treease-editor:site:start',
  SITE_STOP: 'treease-editor:site:stop',
} as const

export type TreeaseEditorIpcChannel = (typeof TREEASE_EDITOR_IPC_CHANNELS)[keyof typeof TREEASE_EDITOR_IPC_CHANNELS]
