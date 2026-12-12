// 「来源」这一概念的唯一定义处。
//
// 动手前先说清两种键——此前 backend 里有 4 套写法，混用导致「同一个技能可能算进两个组」：
//
//   groupOriginKey —— 仓库级：`sourceType:source@ref`，**不含 skillPath**。
//                     用途：registry.groups 的分组键（一个仓库一组）。
//   skillOriginKey —— 技能级：在 groupOriginKey 后加 `#skillPath`。
//                     用途：收藏 / 预设的身份键（同一仓库里不同技能必须能区分）。
//
// 全组键 = `${scopeId}|${groupOriginKey(...)}`，scope 维度只有 groupKey() 负责拼接。
import type { SkillOrigin, SourceCatalog, SourceCatalogEntry } from '../../../shared/skill-manager.ts'
import { skillOriginKey } from '../../../shared/skill-manager.ts'
import { normalizeSource } from '../../infra/fs-primitives.ts'

/** 从「来源目录 + 目录里的一条技能」构造来源 */
export function originOf(catalog: SourceCatalog, entry: SourceCatalogEntry): SkillOrigin {
  return {
    sourceType: catalog.sourceType,
    source: catalog.source,
    sourceUrl: catalog.sourceUrl,
    ref: catalog.ref ?? null,
    skillPath: entry.skillPath,
  }
}

/** 锁里的来源与本次解析出的来源是否指向同一技能（忽略结尾斜杠） */
export function sameSource(
  lock: { sourceType: string, source: string, skillPath?: string },
  catalog: SourceCatalog,
  entry: SourceCatalogEntry,
): boolean {
  return lock.sourceType === catalog.sourceType
    && normalizeSource(lock.source) === normalizeSource(catalog.source)
    && (lock.skillPath ?? entry.skillPath) === entry.skillPath
}

/** 仓库级键：`sourceType:source@ref`（ref 缺省为空串，保留 `@` 以便稳定分割） */
export function groupOriginKey(origin: Pick<SkillOrigin, 'sourceType' | 'source' | 'ref'>): string {
  return `${origin.sourceType}:${origin.source}@${origin.ref ?? ''}`
}

/** 技能级键：仓库级 + `#skillPath`，收藏与预设共用（已在 shared 实现，这里只做转发，避免第二份） */
export function skillKey(origin: SkillOrigin): string {
  return skillOriginKey(origin)
}

/** 组键 = scope + 仓库级键 */
export function groupKey(scopeId: string, origin: Pick<SkillOrigin, 'sourceType' | 'source' | 'ref'>): string {
  return `${scopeId}|${groupOriginKey(origin)}`
}
