// 竖脊子视图（4 个）+ 收进工具栏 ⋯ 菜单的次要目的地（预设 / 项目 / 设置）。
//
// 预设 / 项目 / 设置仍保留路由（index.ts 据此生成 subRoutes），只是不再出现在竖脊里，
// 由 SkillManagerPage 的 ⋯ 菜单按 routeName 跳转；「已移除」复用预设路由（removed 段），
// 「回收站」是 TrashDialog，不是路由。

/** 竖脊：主工作视图 */
export const SKILL_MANAGER_SPINE = [
  { key: 'installed', label: '技能库', routeName: 'tool-skill-manager-installed' },
  { key: 'updates', label: '更新', routeName: 'tool-skill-manager-updates' },
  { key: 'favorites', label: '收藏', routeName: 'tool-skill-manager-favorites' },
  { key: 'discover', label: '发现', routeName: 'tool-skill-manager-discover' },
] as const

/** ⋯ 菜单里的次要目的地（预设 / 已移除 / 项目 / 回收站 / 设置） */
export const SKILL_MANAGER_MENU = [
  { key: 'presets', label: '预设', routeName: 'tool-skill-manager-presets' },
  { key: 'removed', label: '已移除', routeName: 'tool-skill-manager-presets', query: { removed: '1' } },
  { key: 'projects', label: '项目', routeName: 'tool-skill-manager-projects' },
  { key: 'trash', label: '回收站' },
  { key: 'settings', label: '设置', routeName: 'tool-skill-manager-settings' },
] as const

/** 生成路由（subRoutes）用的完整表：竖脊 4 个 + 菜单里的 3 个路由目的地 */
export const SKILL_MANAGER_TABS = [
  ...SKILL_MANAGER_SPINE,
  { key: 'presets', label: '预设', routeName: 'tool-skill-manager-presets' },
  { key: 'projects', label: '项目', routeName: 'tool-skill-manager-projects' },
  { key: 'settings', label: '设置', routeName: 'tool-skill-manager-settings' },
] as const

export type SkillManagerTabKey = (typeof SKILL_MANAGER_TABS)[number]['key']

export function tabKeyFromPath(path: string): SkillManagerTabKey {
  const tail = path.split('/').filter(Boolean).at(-1)
  const tab = SKILL_MANAGER_TABS.find(item => item.key === tail)
  return tab?.key ?? 'installed'
}
