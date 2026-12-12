// 基础原语：路径/数组/指纹/lstat。
//
// 这些函数此前在 installer-core、project-installer、planner-core、disabled、executor、
// project-lock 里各有 1–4 份逐字复制（safeHash/lstatOrNull/unique/fingerprint/normalizeSource）。
// 复制件的危险不在「多写几行」，而在修一处忘另一处——尤其是指纹：它是判断
// 「锁是否被外部改过」的唯一依据，两份实现漂移会让并发保护静默失效。
import { createHash } from 'node:crypto'
import { lstat } from 'node:fs/promises'

/** 去重并保序 */
export function unique<T>(values: readonly T[]): T[] {
  return [...new Set(values)]
}

/** 不存在的路径返回 null，其它错误照常抛（不要用它吞 EACCES） */
export async function lstatOrNull(path: string): Promise<Awaited<ReturnType<typeof lstat>> | null> {
  try {
    return await lstat(path)
  }
  catch {
    return null
  }
}

/** 锁文件与内容指纹的统一写法：`sha256:<hex>` */
export function fingerprint(raw: string): string {
  return `sha256:${createHash('sha256').update(raw).digest('hex')}`
}

/** 比较来源时忽略结尾斜杠（`o/r` 与 `o/r/` 是同一个仓库） */
export function normalizeSource(value: string): string {
  return value.replace(/\/+$/, '')
}
