// 技能名 / 目录名校验的唯一定义处。
//
// 此前有 5 份：installer-core 的 isSafeName、locks/skill-name 的 isSafeSkillKey、
// scanner 的 isSafeName（判定还不一样）、disabled 的 safeName（抛错版）、adopt-core 的内联判断。
// 锁键名 == 目录名，这个判断一旦不一致，就会出现「能装进去但读锁时被拒」的死角。
import { InstallTransactionError } from '../../infra/errors.ts'

export const MAX_SKILL_NAME_LENGTH = 80
export const MAX_NAMES_PER_OPERATION = 200

const SAFE_NAME_PATTERN = /^[\w.-]+$/

/**
 * 技能名 / 目录名是否安全：
 * - 非空、≤80 字符；
 * - 不以 `.` 开头（隐藏目录不进扫描根）；
 * - 只含 `[\w.-]`（拒绝路径分隔符、`..`、空格、盘符冒号）。
 */
export function isSafeSkillName(name: unknown): name is string {
  return typeof name === 'string'
    && name.length > 0
    && name.length <= MAX_SKILL_NAME_LENGTH
    && !name.startsWith('.')
    && SAFE_NAME_PATTERN.test(name)
}

/** 锁键校验：与目录名同一套规则（历史名字，保留给锁解析器） */
export const isSafeSkillKey = isSafeSkillName

/** 规整一批技能名：非空、上限、去重；失败抛统一错误 */
export function normalizeSkillNames(names: string[]): string[] {
  if (!Array.isArray(names) || names.length === 0) {
    throw new InstallTransactionError('empty-selection', '至少选择一个技能')
  }
  if (names.length > MAX_NAMES_PER_OPERATION) {
    throw new InstallTransactionError('too-many-names', `一次最多处理 ${MAX_NAMES_PER_OPERATION} 个技能`)
  }
  return [...new Set(names)]
}
