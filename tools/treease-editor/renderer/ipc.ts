// treease-editor 的渲染层 IPC 唯一 helper 实例（页面只能从这里取，不得自行 createIpcHelpers）。
import type { TreeaseSiteInfo } from '../shared/treease'
import { createIpcHelpers } from '@renderer/shared/ipc/createIpcHelpers'

const helpers = createIpcHelpers('treeaseEditor', 'Treease 编辑器')

function channel(name: 'SITE_INFO' | 'SITE_START' | 'SITE_STOP'): string {
  return helpers.channels()[name]
}

export function getTreeaseSiteInfo(): Promise<TreeaseSiteInfo> {
  return helpers.invoke<TreeaseSiteInfo>(channel('SITE_INFO'))
}

/** 页面挂载时调用（幂等）：首次会真正起本地站点 */
export function startTreeaseSite(): Promise<TreeaseSiteInfo> {
  return helpers.invoke<TreeaseSiteInfo>(channel('SITE_START'))
}

/** 页面卸载时调用：停止站点，不在后台留端口 */
export function stopTreeaseSite(): Promise<void> {
  return helpers.invoke<void>(channel('SITE_STOP'))
}
