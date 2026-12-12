// 卸载决策：纯逻辑，不碰 Electron、不碰数据目录（因此可被单测直接导入）。
//
// 「卸载」刻意不新写删除链路：先算出「从本组选择集里剔除该技能后的集合」，
// 再交给计划器产出 remove 动作、由事务内核执行。于是自动获得回收站、锁条目删除、
// 墓碑、history 与「撤销本次」——这些已被 selection-plan 的测试覆盖。
import type { InstalledSkill, Inventory, Scope } from '../../../shared/skill-manager.ts'

export interface UninstallPlan {
  scope: Scope
  groupKey: string
  /** 剔除目标后的选择集 */
  selection: string[]
  skill: InstalledSkill
}

export function resolveUninstallSelection(
  inventory: Inventory,
  scopeId: string,
  name: string,
): UninstallPlan {
  const scopeInventory = inventory.scopes.find(item => item.scope.id === scopeId)
  if (!scopeInventory) throw new Error(`找不到作用域：${scopeId}`)

  const skill = scopeInventory.skills.find(item => item.name === name)
  if (!skill) throw new Error(`找不到技能：${name}`)
  if (skill.disabled) throw new Error(`「${name}」处于禁用状态：请先启用，再删除`)
  if (!skill.tracked) throw new Error(`「${name}」未托管，请使用「删除未托管技能」`)
  if (skill.installMode === 'symlink') throw new Error(`「${name}」是符号链接：删除只会移除链接，请用「删除未托管技能」`)

  const group = scopeInventory.groups.find(item => item.skills.some(entry => entry.name === name))
  if (!group || group.orphan) throw new Error(`「${name}」没有可对账的仓库组，无法按来源卸载`)

  return {
    scope: scopeInventory.scope,
    groupKey: group.key,
    selection: group.skills.filter(item => item.name !== name).map(item => item.name),
    skill,
  }
}
