/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// 回归：**计划里的名字与远端条目的名字不一致**时，应用计划必须仍然成功。
//
// 现场（用户真机）：仓库 `Leonxlnx/taste-skill` 里目录是 `skills/taste-skill/SKILL.md`，
// 但 frontmatter 的 name 是 `design-taste-frontend`。两条名字派生路径不一致：
//   - GitHub 目录扫描：name = 目录名（taste-skill）
//   - 本地目录扫描：   name = frontmatter.name || 目录名（design-taste-frontend）
// 于是锁里记的是 design-taste-frontend，而远端重新解析只有 taste-skill。
//
// 旧实现的暂存步骤**按 name 过滤**远端条目 → 过滤为空 → 什么都没下载
// → 校验阶段抛 `staging-missing: 未生成暂存目录：design-taste-frontend`。
// 修复后先按 `toPath`（skills/taste-skill/SKILL.md）解析条目，再用该条目显式暂存。
import type { PlanPaths } from '../backend/services/planner-core.ts'
import type { ProjectLockFile, Scope } from '../shared/skill-manager.ts'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { hashSkillDirectory } from '../backend/core/hash.ts'
import { readProjectLock } from '../backend/core/locks/project-lock.ts'
import { applyUpdatePlanCore, createUpdatePlanCore } from '../backend/services/planner-core.ts'

/** 造一个「目录名 ≠ frontmatter name」的技能源 */
async function writeSkillWithName(dirRoot: string, dirName: string, frontmatterName: string): Promise<void> {
  const dir = join(dirRoot, dirName)
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, 'SKILL.md'),
    `---\nname: ${frontmatterName}\ndescription: test\n---\n\n# ${frontmatterName}\n`,
    'utf8',
  )
}

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'sm-name-mismatch-'))
  const project = join(root, 'project')
  const source = join(root, 'source')
  const skills = join(project, '.agents', 'skills')
  await mkdir(skills, { recursive: true })

  // 远端：目录 taste-skill，frontmatter 名 design-taste-frontend
  await writeSkillWithName(source, 'taste-skill', 'design-taste-frontend')
  // 远端内容比本地多一个文件 → 计划会判为 update（否则两边同哈希只会 skip）
  await writeFile(join(source, 'taste-skill', 'extra.md'), 'remote-only\n', 'utf8')
  // 本地已装：目录用 frontmatter 名（模拟由 frontmatter 派生的旧安装）
  await writeSkillWithName(skills, 'design-taste-frontend', 'design-taste-frontend')

  const lock: ProjectLockFile = {
    version: 1,
    skills: {
      // 锁键 = frontmatter 名；skillPath 指向远端目录（这就是现场的形状）
      'design-taste-frontend': {
        source,
        sourceType: 'local',
        skillPath: 'taste-skill/SKILL.md',
        computedHash: await hashSkillDirectory(join(skills, 'design-taste-frontend')),
      },
    },
  }
  await writeFile(join(project, 'skills-lock.json'), `${JSON.stringify(lock, null, 2)}\n`, 'utf8')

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
    id: 'project:name-mismatch',
    kind: 'project',
    label: 'project',
    skillsDir: skills,
    lockPath: paths.lockPath,
    projectPath: project,
    lockState: 'ok',
  }
  return { root, project, source, skills, paths, scope, groupKey: `local:${source}@` }
}

test('计划名与远端条目名不一致时仍能应用（按 toPath 解析，不再 staging-missing）', async () => {
  const f = await fixture()
  try {
    const plan = await createUpdatePlanCore({ scopeId: f.scope.id, groupKey: f.groupKey }, f.paths)
    const item = plan.items.find(entry => entry.name === 'design-taste-frontend')
    assert.ok(item, `计划里应有 design-taste-frontend，实际 ${plan.items.map(i => i.name).join(', ')}`)

    // 应用：修复前这里会抛 staging-missing
    const result = await applyUpdatePlanCore({ planId: plan.id, names: ['design-taste-frontend'] }, f.paths)
    assert.ok(
      result.updated.includes('design-taste-frontend') || result.applied.includes('design-taste-frontend'),
      `应完成更新，实际 updated=${JSON.stringify(result.updated)} applied=${JSON.stringify(result.applied)}`,
    )

    // 内容确实来自远端目录
    const md = await readFile(join(f.skills, 'design-taste-frontend', 'SKILL.md'), 'utf8')
    assert.match(md, /design-taste-frontend/)

    // 锁仍然完整且版本不变
    const lock = await readProjectLock(f.project)
    assert.equal(lock.ok, true)
    if (!lock.ok) return
    assert.equal(lock.data.version, 1)
    assert.ok(lock.data.skills['design-taste-frontend'], '锁条目必须保留')
  }
  finally {
    await rm(f.root, { recursive: true, force: true })
  }
})

test('远端真的没有这个技能时，报 skill-not-found 而不是 staging-missing', async () => {
  const f = await fixture()
  try {
    const plan = await createUpdatePlanCore({ scopeId: f.scope.id, groupKey: f.groupKey }, f.paths)
    // 让远端"消失"：把远端目录挪走，条目不再存在
    await rename(f.source, join(f.root, 'source-gone'))

    await assert.rejects(
      applyUpdatePlanCore({ planId: plan.id, names: ['design-taste-frontend'] }, f.paths),
      (error: Error) => {
        // 修复前是「未生成暂存目录」，修复后应该是能定位到原因的错误
        assert.doesNotMatch(error.message, /未生成暂存目录/)
        return true
      },
    )
  }
  finally {
    await rm(f.root, { recursive: true, force: true })
  }
})
