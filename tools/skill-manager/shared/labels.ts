// 状态 / 动作 / 原因 / 进度阶段的**唯一**标签表。
//
// 为什么必须在 shared：此前 SkillManagerPage 有一份 STATE_META（15 项）、UpdatePlanPanel 有一份
// ACTION_META（10 项），两份都各自硬编码中文与颜色，且都只是「刚好覆盖」——新增一个状态时
// 表格里会静默渲染出 undefined，而计划行当时只渲染了一个彩色圆点、没有动作名。
//
// 约定：tone 用 UiChip 的词表（neutral | primary | success | warning | danger | info），
// 渲染文字 + 颜色都从这里取，不在模板里写条件分支。
import type { PlanAction, ProgressPhase, RemovedReason, SkillState } from './skill-manager'

export type LabelTone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'info'

export interface SkillStateMeta {
  label: string
  tone: LabelTone
  /** 一句话解释这个状态意味着什么（用在 tooltip / 提示行） */
  hint: string
}

export const SKILL_STATE_META: Record<SkillState, SkillStateMeta> = {
  'ok': { label: '已同步', tone: 'success', hint: '本地内容与上次记录的基线一致，远端也没有变化' },
  'update-available': { label: '可更新', tone: 'primary', hint: '远端内容比本地记录的版本新' },
  'modified': { label: '本地已改', tone: 'warning', hint: '磁盘内容与该技能的基线哈希不一致，覆盖前请确认' },
  'missing': { label: '缺失', tone: 'danger', hint: '记录里选了这个技能，但目录不存在' },
  'orphan': { label: '未托管', tone: 'neutral', hint: '目录里有这个技能，但锁与记录都没有它的来源' },
  'invalid': { label: '异常', tone: 'danger', hint: '断链、缺少 SKILL.md 或 frontmatter 无法解析' },
  'removed-upstream': { label: '上游已删', tone: 'warning', hint: '仓库里已经没有这个技能，可移除或保留本地' },
  'removed-external': { label: '外部删除', tone: 'neutral', hint: '目录与锁条目都没了，但记录里还能看到它的来源' },
  'moved': { label: '已挪位', tone: 'info', hint: '来源里的路径变了，按新路径更新可保留收藏与记录' },
  'disabled': { label: '已禁用', tone: 'neutral', hint: '已移出扫描目录，agent 不会加载它；内容仍在禁用区' },
  'disabled-drift': { label: '禁用被恢复', tone: 'warning', hint: '记录说它被禁用，但扫描目录里又出现了' },
  'linked': { label: '链接', tone: 'info', hint: '这是一个符号链接，由外部管理；删除只动链接本身' },
  'legacy': { label: '旧记录', tone: 'warning', hint: '锁条目缺少 skillPath，只能按同名匹配或重新安装' },
  'shadowed': { label: '被覆盖', tone: 'info', hint: '项目里有同名技能，项目优先于全局' },
  'unknown': { label: '未知', tone: 'neutral', hint: '远端不可达或仓库过大被截断，不代表技能消失' },
}

export interface PlanActionMeta {
  label: string
  tone: LabelTone
  /** 这个动作是否可以在「应用」时勾选执行 */
  executable: boolean
  hint: string
}

export const PLAN_ACTION_META: Record<PlanAction, PlanActionMeta> = {
  update: { label: '更新', tone: 'primary', executable: true, hint: '用远端最新内容覆盖本地' },
  add: { label: '未安装', tone: 'info', executable: true, hint: '远端有这个技能、本地没装；勾上即安装' },
  install: { label: '安装', tone: 'primary', executable: true, hint: '新勾选的技能，需要落盘' },
  remove: { label: '失效', tone: 'warning', executable: true, hint: '上游已无此技能，将移入回收站并从锁移除' },
  move: { label: '挪位', tone: 'info', executable: true, hint: '来源内路径变化，按新路径更新' },
  reinstall: { label: '重装', tone: 'primary', executable: true, hint: '选中了但本地目录不存在' },
  conflict: { label: '冲突', tone: 'danger', executable: false, hint: '本地已修改，需要你决定覆盖还是保留' },
  ambiguous: { label: '无法定位', tone: 'warning', executable: false, hint: '仓库里有多个同名技能，无法确定是哪一个' },
  unknown: { label: '未知', tone: 'neutral', executable: false, hint: '远端状态无法确认，稍后重试' },
  skip: { label: '无变化', tone: 'neutral', executable: false, hint: '本地与远端一致' },
}

export const REMOVED_REASON_LABEL: Record<RemovedReason, string> = {
  'uninstall': '手动卸载',
  'removed-upstream': '上游已删除',
  'external': '外部删除',
}

export const PROGRESS_PHASE_LABEL: Record<ProgressPhase, string> = {
  resolve: '解析来源',
  download: '下载内容',
  extract: '解压',
  validate: '校验技能',
  trash: '移入回收站',
  commit: '写入目录',
  lock: '更新锁文件',
  registry: '记录状态',
  done: '完成',
  error: '失败',
}

/** 安装方式 / 作用域等短标签 */
export const INSTALL_MODE_LABEL = { copy: '副本', symlink: '链接' } as const
export const SCOPE_KIND_LABEL = { global: '全局', project: '项目', folder: '文件夹' } as const

export function stateMeta(state: SkillState): SkillStateMeta {
  return SKILL_STATE_META[state] ?? SKILL_STATE_META.unknown
}

export function planActionMeta(action: PlanAction): PlanActionMeta {
  return PLAN_ACTION_META[action] ?? PLAN_ACTION_META.unknown
}
