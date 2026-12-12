// 主进程 → 渲染层的进度推送。
//
// 约束：
// - 通道必须在通道表里以 EVENT_ 开头，否则 preload 的 on() 白名单会拒绝注册；
// - 节流 ≥100ms，避免下载/解压阶段把 IPC 刷爆（终态 done/error 永远直发，不被节流吞掉）；
// - 窗口已销毁时静默丢弃：任务不该因为 UI 关了而失败。
import type { WebContents } from 'electron'
import type { ProgressEvent, ProgressNotice } from '../../shared/skill-manager.ts'
import { SKILL_MANAGER_CHANNELS } from '../../shared/skill-manager.ts'

const MIN_INTERVAL_MS = 100

export type ProgressReporter = (notice: ProgressNotice) => void

/** 无窗场景（测试、后台清理）用的空实现，避免每处都判空 */
export const noopProgress: ProgressReporter = () => {}

export function createProgressReporter(sender: WebContents | undefined, operationId: string): ProgressReporter {
  let lastSentAt = 0
  let lastKey = ''

  return (notice: ProgressNotice): void => {
    if (!sender || sender.isDestroyed()) return

    const now = Date.now()
    const key = `${notice.phase}:${notice.label ?? ''}:${notice.current ?? ''}:${notice.total ?? ''}`
    const terminal = notice.phase === 'done' || notice.phase === 'error'
    // 同一条进度重复推（常见于逐文件回调）直接丢；非终态再受时间窗限制
    if (key === lastKey) return
    if (!terminal && now - lastSentAt < MIN_INTERVAL_MS) return

    lastKey = key
    lastSentAt = now
    const event: ProgressEvent = { ...notice, operationId, at: new Date(now).toISOString() }
    try {
      sender.send(SKILL_MANAGER_CHANNELS.EVENT_PROGRESS, event)
    }
    catch {
      // 渲染层已销毁 / 导航中：忽略
    }
  }
}
