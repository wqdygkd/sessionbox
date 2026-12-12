/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// 改选（selection）计划的语义测试。
//
// 这是 U4 的核心：旧实现「管理技能」只能安装、不能卸载，因为请求里根本没有移除语义。
// 现在勾选集合 = 期望成员关系，走同一个计划器：
//   本地有但没勾 → remove；远端有且勾了 → install；两者一次事务执行。
// 这一组测试锁住的就是「勾选语义」，防止以后被改回「只加不减」。
import type { PlanPaths } from '../backend/services/planner-core.ts'
import type { ProjectLockFile, Scope } from '../shared/skill-manager.ts'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { hashSkillDirectory } from '../backend/core/hash.ts'
import { readProjectLock } from '../backend/core/locks/project-lock.ts'
import { applyUpdatePlanCore, createUpdatePlanCore } from '../backend/services/planner-core.ts'

async function writeSkill(root: string, name: string, body: string): Promise<void> {
  const dir = join(root, name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${body}\n---\n\n${body}\n`, 'utf8')
}

/** 项目里装 keep / drop 两个；远端有 keep / drop / fresh 三个 */
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'sm-selection-'))
  const project = join(root, 'project')
  const source = join(root, 'source')
  const skills = join(project, '.agents', 'skills')
  await mkdir(skills, { recursive: true })

  await writeSkill(source, 'keep', 'keep-v1')
  await writeSkill(source, 'drop', 'drop-v1')
  await writeSkill(source, 'fresh', 'fresh-v1')
  await writeSkill(skills, 'keep', 'keep-v1')
  await writeSkill(skills, 'drop', 'drop-v1')

  const entries: ProjectLockFile['skills'] = {}
  for (const name of ['keep', 'drop']) {
    entries[name] = {
      source,
      sourceType: 'local',
      skillPath: `${name}/SKILL.md`,
      computedHash: await hashSkillDirectory(join(skills, name)),
    }
  }
  await writeFile(join(project, 'skills-lock.json'), `${JSON.stringify({ version: 1, skills: entries }, null, 2)}\n`, 'utf8')

  const paths: PlanPaths = {
    projectPath: project,
    skillsDir: skills,
    lockPath: join(project, 'skills-lock.json'),
    trashRoot: join(root, 'trash'),
    registryPath: join(root, 'registry.json'),
    historyPath: join(root, 'history.json'),
    stagingRoot: join(root, 'staging'),
    backupRoot: join(root, 'lock-backups'),
  }
  const scope: Scope = {
    id: 'project:selection-test',
    kind: 'project',
    label: 'project',
    skillsDir: skills,
    lockPath: paths.lockPath,
    projectPath: project,
    lockState: 'ok',
  }
  return { root, project, source, skills, paths, scope, groupKey: `local:${source}@` }
}

test('改选：取消勾选已装技能 → remove，新勾选远端技能 → install', async () => {
  const f = await fixture()
  try {
    const plan = await createUpdatePlanCore(
      { scopeId: f.scope.id, groupKey: f.groupKey },
      f.paths,
      {},
      { selection: ['keep', 'fresh'] },
    )

    assert.equal(plan.kind, 'selection', '改选计划必须有独立的 kind，不能被当成普通更新')
    const byName = Object.fromEntries(plan.items.map(item => [item.name, item]))

    assert.equal(byName.keep.action, 'skip', '保持勾选且无变化的技能不产生动作')
    assert.equal(byName.drop.action, 'remove', '取消勾选的已装技能应移除')
    assert.equal(byName.drop.selectedByDefault, true, '移除项默认勾选（用户明确表达过不要它）')
    assert.equal(byName.fresh.action, 'install', '新勾选的远端技能应安装')
    assert.equal(byName.fresh.selectedByDefault, true)
    assert.equal(plan.summary.remove, 1)
    assert.equal(plan.summary.install, 1)
  }
  finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test('改选：未勾选的远端技能保持 add，不会被动安装', async () => {
  const f = await fixture()
  try {
    const plan = await createUpdatePlanCore(
      { scopeId: f.scope.id, groupKey: f.groupKey },
      f.paths,
      {},
      { selection: ['keep', 'drop'] },
    )
    const byName = Object.fromEntries(plan.items.map(item => [item.name, item]))
    assert.equal(byName.fresh.action, 'add', '远端有但没勾的只提示，不安装')
    assert.equal(byName.fresh.selectedByDefault, false)
    assert.equal(byName.drop.action, 'skip')
    assert.equal(plan.summary.install, 0)
    assert.equal(plan.summary.remove, 0)
  }
  finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test('改选：应用后磁盘与锁同时反映新成员关系（装 1 卸 1）', async () => {
  const f = await fixture()
  try {
    const plan = await createUpdatePlanCore(
      { scopeId: f.scope.id, groupKey: f.groupKey },
      f.paths,
      {},
      { selection: ['keep', 'fresh'] },
    )
    const names = plan.items
      .filter(item => item.action === 'install' || item.action === 'remove')
      .map(item => item.name)

    const result = await applyUpdatePlanCore({ planId: plan.id, names }, f.paths)
    assert.deepEqual(result.updated, ['fresh'])
    assert.deepEqual(result.removed, ['drop'])

    // 磁盘：fresh 装上了，drop 进回收站（目录不再存在）
    const freshMd = await readFile(join(f.skills, 'fresh', 'SKILL.md'), 'utf8')
    assert.match(freshMd, /fresh-v1/)
    const dropExists = await readFile(join(f.skills, 'drop', 'SKILL.md'), 'utf8').then(() => true, () => false)
    assert.equal(dropExists, false, '取消勾选的技能目录应被移走')

    // 锁：fresh 有、drop 没有，且版本保持 v1
    const lock = await readProjectLock(f.project)
    assert.equal(lock.ok, true)
    if (!lock.ok) return
    assert.equal(lock.data.version, 1)
    assert.ok(lock.data.skills.fresh, '安装项应写入锁')
    assert.equal(lock.data.skills.drop, undefined, '移除项应从锁删除')
    assert.ok(lock.data.skills.keep, '保持勾选的技能不受影响')
  }
  finally {
    await rm(f.root, { recursive: true, force: true })
  }
})
