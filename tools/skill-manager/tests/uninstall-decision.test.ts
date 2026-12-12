/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// 卸载决策的纯函数测试：谁能删、删的时候从选择集里去掉谁。
// 真正的删除动作复用 selection 计划的 remove 分支，已由 selection-plan.test.ts 覆盖。
import type { InstalledSkill, Inventory, RepoGroupView, ScanSummary, Scope } from '../shared/skill-manager.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { resolveUninstallSelection } from '../backend/core/plan/uninstall.ts'

function skill(name: string, extra: Partial<InstalledSkill> = {}): InstalledSkill {
  return {
    key: `global:${name}`,
    name,
    dirName: name,
    scopeId: 'global',
    origin: { sourceType: 'github', source: 'o/r', ref: null, skillPath: `skills/${name}/SKILL.md` },
    state: 'ok',
    stateReasons: [],
    installMode: 'copy',
    localModified: false,
    disabled: false,
    tracked: true,
    forked: false,
    ...extra,
  }
}

function summary(): ScanSummary {
  return {
    total: 3,
    onDisk: 3,
    tracked: 3,
    untracked: 0,
    ok: 3,
    update: 0,
    modified: 0,
    missing: 0,
    orphan: 0,
    linked: 0,
    invalid: 0,
    disabled: 0,
    issueCount: 0,
  }
}

function inventoryOf(skills: InstalledSkill[], groups: RepoGroupView[]): Inventory {
  const scope: Scope = {
    id: 'global',
    kind: 'global',
    label: '全局',
    skillsDir: '/skills',
    lockPath: '/.skill-lock.json',
    lockState: 'ok',
  }
  return {
    scannedAt: new Date().toISOString(),
    scopes: [{ scope, groups, skills, removed: [], diagnostics: [], summary: summary() }],
  }
}

function groupOf(skills: InstalledSkill[]): RepoGroupView {
  return {
    key: 'global|github:o/r@',
    scopeId: 'global',
    origin: { sourceType: 'github', source: 'o/r', ref: null },
    displayName: 'o/r',
    host: 'github.com',
    orphan: false,
    skills,
    counts: {
      remoteTotal: 3,
      selected: skills.length,
      installed: skills.length,
      ok: 3,
      update: 0,
      modified: 0,
      removed: 0,
      missing: 0,
      orphan: 0,
      linked: 0,
      invalid: 0,
      disabled: 0,
    },
  }
}

test('卸载决策：选择集 = 同组其余技能（不含目标）', () => {
  const a = skill('alpha')
  const b = skill('beta')
  const c = skill('gamma')
  const inventory = inventoryOf([a, b, c], [groupOf([a, b, c])])

  const result = resolveUninstallSelection(inventory, 'global', 'beta')
  assert.equal(result.groupKey, 'global|github:o/r@')
  assert.deepEqual(result.selection, ['alpha', 'gamma'], '目标必须从选择集里剔除')
  assert.equal(result.scope.id, 'global')
})

test('卸载决策：禁止删除未托管 / 已禁用 / 链接技能，并给出可操作提示', () => {
  const orphan = skill('orphan-one', { tracked: false })
  const disabled = skill('disabled-one', { disabled: true })
  const linked = skill('linked-one', { installMode: 'symlink' })
  const orphanGroup: RepoGroupView = { ...groupOf([orphan]), orphan: true }
  const inventory = inventoryOf([orphan, disabled, linked], [orphanGroup, groupOf([disabled, linked])])

  assert.throws(() => resolveUninstallSelection(inventory, 'global', 'orphan-one'), /未托管/)
  assert.throws(() => resolveUninstallSelection(inventory, 'global', 'disabled-one'), /请先启用/)
  assert.throws(() => resolveUninstallSelection(inventory, 'global', 'linked-one'), /符号链接/)
})

test('卸载决策：技能不存在或作用域不存在时报错', () => {
  const inventory = inventoryOf([skill('alpha')], [groupOf([skill('alpha')])])
  assert.throws(() => resolveUninstallSelection(inventory, 'global', 'nope'), /找不到技能/)
  assert.throws(() => resolveUninstallSelection(inventory, 'project:missing', 'alpha'), /找不到作用域/)
})
