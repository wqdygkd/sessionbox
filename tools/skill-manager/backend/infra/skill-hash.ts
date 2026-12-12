// 内容哈希的安全包装：算不出来时返回 undefined，而不是让整个扫描/安装失败。
//
// 这份实现此前在 installer-core 与 project-installer 各有一份 `safeHash`，
// 语义是「哈希是辅助信息，失败不该阻断主流程」——这个决定只该写一次。
import { hashSkillDirectory } from '../core/hash.ts'

export async function safeHashOf(path: string): Promise<string | undefined> {
  try {
    return await hashSkillDirectory(path)
  }
  catch {
    return undefined
  }
}
