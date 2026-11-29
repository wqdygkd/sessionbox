// treease 站点的起停：一个工具只可能有一个页面实例，所以没有引用计数，也没有启动队列。
//
// 站点是懒启动的（首次打开工具页才起服务），关闭工具页即停：不在后台留端口。
import type { TreeaseSiteInfo } from '../../shared/treease.ts'
import type { TreeaseSiteServer } from '../site/site-server.ts'
import { logger } from '../../../../backend/utils/logger.ts'
import { TREEASE_SITE_ENTRY_PATH, TREEASE_SITE_PORT } from '../../shared/treease.ts'
import { startTreeaseSite } from '../site/site-server.ts'
import { hasTreeaseSite, resolveTreeaseSiteRoot } from '../store/site-store.ts'

const EMPTY: TreeaseSiteInfo = { ready: false, url: null, error: null }

let server: TreeaseSiteServer | null = null
let failure: string | null = null

export function getTreeaseSiteStatus(): TreeaseSiteInfo {
  return server ? { ready: true, url: `${server.url}${TREEASE_SITE_ENTRY_PATH}`, error: null } : { ...EMPTY, error: failure }
}

/** 幂等：页面挂载时调用；已在运行就只回状态 */
export async function startTreeaseSiteService(): Promise<TreeaseSiteInfo> {
  if (server) return getTreeaseSiteStatus()
  failure = null

  const rootDir = resolveTreeaseSiteRoot()
  if (!hasTreeaseSite(rootDir)) {
    failure = `未找到 treease 站点产物（${rootDir}）：仓库内在根目录运行 pnpm treease:build；安装版请重新打包`
    logger.warn('treease site not started: build output missing', { rootDir })
    return getTreeaseSiteStatus()
  }

  try {
    server = await startTreeaseSite(rootDir, TREEASE_SITE_PORT)
    logger.info('treease site ready', { url: server.url })
  } catch (error) {
    failure = (error as Error).message
    logger.warn('treease site failed to start', { error: failure })
  }
  return getTreeaseSiteStatus()
}

/** 关闭工具页 / 退出应用时停服务；未启动则无操作 */
export async function stopTreeaseSiteService(): Promise<void> {
  if (!server) return
  await server.stop()
  server = null
  logger.info('treease site stopped')
}
