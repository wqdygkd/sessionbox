// 列表筛选 / 搜索 / 计数的纯函数。
//
// 抽到 shared 的原因：后端曾经为「筛选」专门开了一条 list-skills 通道，并在 handler 里
// 自己拼 groupKey 字符串跟视图里的分组键对不上；而真正的筛选条件（状态、关键词）
// 完全由前端决定。现在后端只返回整份 Inventory，筛选在这里做，可单测、无 IPC 往返。
import type { InstalledSkill, RepoGroupView, ScanSummary, SkillOrigin, SkillState } from './skill-manager'

/** 技能库的状态筛选；`abnormal` 单独一档，避免 invalid / legacy 无处可去 */
export type StateFilter = 'all' | 'update' | 'removed' | 'orphan' | 'abnormal' | 'disabled'

export const STATE_FILTERS: Array<{ key: StateFilter, label: string }> = [
  { key: 'all', label: '全部' },
  { key: 'update', label: '待更新' },
  { key: 'removed', label: '失效' },
  { key: 'orphan', label: '未托管' },
  { key: 'abnormal', label: '异常' },
  { key: 'disabled', label: '已禁用' },
]

const FILTER_STATES: Record<Exclude<StateFilter, 'all'>, readonly SkillState[]> = {
  update: ['update-available', 'modified', 'moved'],
  removed: ['removed-upstream', 'removed-external'],
  orphan: ['orphan', 'linked'],
  abnormal: ['invalid', 'legacy', 'shadowed', 'unknown'],
  disabled: ['disabled', 'disabled-drift'],
}

export function matchesStateFilter(state: SkillState, filter: StateFilter): boolean {
  if (filter === 'all') return true
  return FILTER_STATES[filter].includes(state)
}

/** 搜索命中：名称、描述、分类、来源路径、仓库。空查询恒真。 */
export function matchesQuery(skill: InstalledSkill, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const fields = [
    skill.name,
    skill.frontmatterName,
    skill.description,
    skill.category,
    skill.skillPath,
    skill.origin?.source,
    skill.origin?.sourceUrl,
  ]
  return fields.some(field => typeof field === 'string' && field.toLowerCase().includes(q))
}

/** 单个仓库组里可见的技能（先按状态再按关键词） */
export function visibleSkills(
  skills: readonly InstalledSkill[],
  filter: StateFilter,
  query: string,
): InstalledSkill[] {
  return skills.filter(skill => matchesStateFilter(skill.state, filter) && matchesQuery(skill, query))
}

/**
 * 过滤后的仓库组：没有可见技能的组直接丢弃。
 * 未托管组（origin 未知）不与其它组混排——调用方按 orphan 标记单独渲染。
 */
export function filterGroups(
  groups: readonly RepoGroupView[],
  filter: StateFilter,
  query: string,
): RepoGroupView[] {
  const result: RepoGroupView[] = []
  for (const group of groups) {
    const skills = visibleSkills(group.skills, filter, query)
    if (skills.length === 0) continue
    result.push({ ...group, skills })
  }
  return result
}

/** 每个筛选档位的计数（用于工具条上的数字） */
export function countByFilter(skills: readonly InstalledSkill[]): Record<StateFilter, number> {
  const counts: Record<StateFilter, number> = {
    all: skills.length,
    update: 0,
    removed: 0,
    orphan: 0,
    abnormal: 0,
    disabled: 0,
  }
  for (const skill of skills) {
    for (const key of Object.keys(FILTER_STATES) as Array<Exclude<StateFilter, 'all'>>) {
      if (FILTER_STATES[key].includes(skill.state)) counts[key]++
    }
  }
  return counts
}

/**
 * 需要用户处理的技能数。
 * 口径按 ScanSummary 实际拥有的字段：可更新 / 本地已改 / 缺失 / 异常。
 * 不含未托管（常态，不是故障），也不含 disabled（那是用户主动选择）。
 */
export function summaryIssueCount(summary: ScanSummary): number {
  return summary.update + summary.modified + summary.missing + summary.invalid
}

/** 仓库组的「待处理」数：与 summaryIssueCount 同口径，只统计该组 */
export function groupIssueCount(group: RepoGroupView): number {
  return group.counts.update
    + group.counts.removed
    + group.counts.missing
    + group.counts.invalid
    + group.counts.modified
}

/** 来源的一句话描述：GitHub 省略协议，git 保留 host，本地显示 basename */
export function describeOrigin(origin: SkillOrigin | undefined): string {
  if (!origin?.source) return '来源未知'
  if (origin.sourceType === 'github') return origin.source
  if (origin.sourceType === 'local') {
    const tail = origin.source.split(/[\\/]/).filter(Boolean).at(-1)
    return tail ? `本地 · ${tail}` : '本地来源'
  }
  return origin.source
}

/**
 * 远程来源的可打开地址；本地 / 未知来源返回 null（界面据此隐藏「打开来源」）。
 *
 * 规则：
 * - `github`：拼 `https://github.com/<owner/repo>`。**只有记录了 ref 时**才深链到技能目录
 *   （`/tree/<ref>/<dir>`）——没记 ref 就猜默认分支会给出 404 链接，不如停在仓库根。
 * - `git`：只认 http(s) 的 `sourceUrl`/`source`；`git@host:…` 这类 SSH 形态不擅自改写。
 * - `local` / `node_modules` / `unknown`：没有可打开的网页。
 */
export function sourceWebUrl(origin: SkillOrigin | undefined): string | null {
  if (!origin?.source) return null

  if (origin.sourceType === 'github') {
    const repo = origin.source.replace(/^https?:\/\/github\.com\//i, '').replace(/\.git$/i, '').replace(/\/+$/, '')
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) return null
    const base = `https://github.com/${repo}`
    const ref = origin.ref?.trim()
    const dir = origin.skillPath ? origin.skillPath.split('/').slice(0, -1).join('/') : ''
    // 根技能（skillPath 就是 SKILL.md）没有子目录可深链
    if (ref && dir) return `${base}/tree/${encodeURIComponent(ref)}/${dir.split('/').map(encodeURIComponent).join('/')}`
    return base
  }

  if (origin.sourceType === 'git') {
    const candidate = origin.sourceUrl ?? origin.source
    return /^https?:\/\//i.test(candidate) ? candidate : null
  }

  return null
}

/** 字节数（≤1 GB 用 MB/KB，超过用 GB） */export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit++
  }
  return `${value.toFixed(value >= 100 || unit === 0 ? 0 : 1)} ${units[unit]}`
}
