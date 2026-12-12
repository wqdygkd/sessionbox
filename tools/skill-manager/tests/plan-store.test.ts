/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// 计划持久化：检查更新 → 重启 → 仍能应用。
//
// 之前计划只存在内存 Map（15 分钟 TTL），重启后 `apply-plan` 直接 `plan-not-found`。
// 这组测试直接打存储层：save → 用**全新的一次 load** 取回（等价于重启后的路径），
// 以及过期清理与坏文件容错。
import type { PlanContext } from '../backend/core/plan/store.ts'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  configurePlanStore,
  dropPlanFromDisk,
  loadPlanFromDisk,
  PLAN_TTL_MS,
  pruneExpiredPlans,
  savePlanToDisk,
} from '../backend/core/plan/store.ts'

function context(overrides: Partial<PlanContext> = {}): PlanContext {
  return {
    plan: {
      id: 'plan_123_abcd',
      kind: 'update',
      scopeId: 'global',
      groupKey: 'global|github:o/r@',
      createdAt: new Date().toISOString(),
      resolvedRef: 'main',
      commitSha: 'deadbeef',
      items: [{
        name: 'alpha',
        action: 'update',
        localModified: false,
        selectedByDefault: true,
        reasons: ['upstream-changed'],
      }],
      summary: {} as PlanContext['plan']['summary'],
      warnings: [],
    },
    scope: {
      id: 'global',
      kind: 'global',
      label: '全局',
      skillsDir: '/skills',
      lockPath: '/.skill-lock.json',
      lockState: 'ok',
    },
    paths: {
      skillsDir: '/skills',
      lockPath: '/.skill-lock.json',
      trashRoot: '/trash',
      registryPath: '/registry.json',
      historyPath: '/history.json',
      stagingRoot: '/staging',
      backupRoot: '/backups',
    },
    catalog: {
      sourceType: 'github',
      source: 'o/r',
      ref: null,
      resolvedRef: 'main',
      displayName: 'o/r',
      host: 'github.com',
      rootSkill: false,
      total: 1,
      entries: [{ name: 'alpha', skillPath: 'skills/alpha/SKILL.md', folderSha: 'sha1' }],
      fetchedAt: new Date().toISOString(),
      warnings: [],
    },
    lockRaw: '{"version":3}',
    lockSkills: { alpha: { source: 'o/r', sourceType: 'github', skillFolderHash: 'sha1' } },
    lockData: { version: 3, skills: {} },
    records: {},
    origins: new Map([['alpha', { sourceType: 'github', source: 'o/r', skillPath: 'skills/alpha/SKILL.md' }]]),
    createdAtMs: Date.now(),
    ...overrides,
  }
}

test('计划落盘后可完整读回（origins 从 Map 还原）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sm-plan-store-'))
  configurePlanStore(root)
  try {
    await savePlanToDisk(context())
    const loaded = await loadPlanFromDisk('plan_123_abcd')
    assert.ok(loaded, '重启后必须能从磁盘找回计划')
    assert.equal(loaded.plan.id, 'plan_123_abcd')
    assert.equal(loaded.plan.items[0].name, 'alpha')
    assert.equal(loaded.lockRaw, '{"version":3}')
    assert.deepEqual(loaded.lockSkills.alpha, { source: 'o/r', sourceType: 'github', skillFolderHash: 'sha1' })
    assert.equal(loaded.paths.backupRoot, '/backups')
    // origins 是 Map，JSON 化后要能还原成 Map（apply 阶段按名字取来源）
    assert.equal(loaded.origins instanceof Map, true)
    assert.deepEqual(loaded.origins.get('alpha'), { sourceType: 'github', source: 'o/r', skillPath: 'skills/alpha/SKILL.md' })
  }
  finally {
    configurePlanStore(undefined)
    await rm(root, { recursive: true, force: true })
  }
})

test('未注入根目录时退化为纯内存：读写都返回空且不报错', async () => {
  configurePlanStore(undefined)
  await savePlanToDisk(context())
  assert.equal(await loadPlanFromDisk('plan_123_abcd'), null)
  assert.equal(await pruneExpiredPlans(), 0)
})

test('过期计划被清理，且清理结果不会留下坏文件', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sm-plan-prune-'))
  configurePlanStore(root)
  try {
    await savePlanToDisk(context({ plan: { ...context().plan, id: 'plan_old_1' }, createdAtMs: Date.now() - PLAN_TTL_MS - 1000 }))
    await savePlanToDisk(context({ plan: { ...context().plan, id: 'plan_new_2' } }))
    await writeFile(join(root, 'plan_broken.json'), 'not json', 'utf8')

    const removed = await pruneExpiredPlans()
    assert.equal(removed, 2, '过期计划与坏文件都应被清掉')

    const names = (await readdir(root)).sort()
    assert.deepEqual(names, ['plan_new_2.json'], '只应留下未过期的计划')
    assert.ok(await loadPlanFromDisk('plan_new_2'))
  }
  finally {
    configurePlanStore(undefined)
    await rm(root, { recursive: true, force: true })
  }
})

test('删除计划后读不到（应用成功后不该还能重复应用）', async () => {
  const root = await mkdtemp(join(tmpdir(), 'sm-plan-drop-'))
  configurePlanStore(root)
  try {
    await savePlanToDisk(context())
    await dropPlanFromDisk('plan_123_abcd')
    assert.equal(await loadPlanFromDisk('plan_123_abcd'), null)
  }
  finally {
    configurePlanStore(undefined)
    await rm(root, { recursive: true, force: true })
  }
})
