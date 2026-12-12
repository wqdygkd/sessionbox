/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
import type { InstallPaths } from '../backend/services/installer-core.ts'
import type { ProjectInstallPaths } from '../backend/services/project-installer.ts'
// 双 scope 对照：把同一场景分别喂给全局与项目两个适配器，断言「结论相同、只有锁格式不同」。
//
// 这组测试是合并 installSkillsCore / installSkillsToProject 之后的安全网：
// 两个事务体原本逐行重复，合并成一个内核时最怕「某一侧的语义被另一侧带偏」——
// 单独的 installer.test / project-installer.test 各自都能过，却看不出这种偏差。
import type { InstallResult, InstallSkillsRequest } from '../shared/skill-manager.ts'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'
import { after, before, test } from 'node:test'
import { installSkillsCore } from '../backend/services/installer-core.ts'
import { installSkillsToProject } from '../backend/services/project-installer.ts'

interface ScopeProbe {
  kind: 'global' | 'project'
  install: (input: InstallSkillsRequest) => Promise<InstallResult>
  lockPath: string
  skillsDir: string
  projectPath?: string
  registryPath: string
  historyPath: string
}

let root = ''
let globalScope: ScopeProbe
let projectScope: ScopeProbe

function globalPaths(base: string): InstallPaths {
  return {
    skillsDir: join(base, 'global', 'skills'),
    lockPath: join(base, 'global', '.skill-lock.json'),
    trashRoot: join(base, 'trash'),
    registryPath: join(base, 'config', 'registry.json'),
    historyPath: join(base, 'config', 'history.json'),
    stagingRoot: join(base, 'cache', 'staging'),
  }
}

function projectPaths(base: string, projectPath: string): ProjectInstallPaths {
  return {
    projectPath,
    skillsDir: join(projectPath, '.agents', 'skills'),
    lockPath: join(projectPath, 'skills-lock.json'),
    trashRoot: join(base, 'trash'),
    registryPath: join(base, 'config', 'registry.json'),
    historyPath: join(base, 'config', 'history.json'),
    stagingRoot: join(base, 'cache', 'staging'),
    backupRoot: join(base, 'config', 'lock-backups'),
  }
}

/** 造一个「目录里只有一个技能」的本地来源 */
async function makeSource(dirName: string, skillName: string, body = 'demo'): Promise<string> {
  const source = join(root, 'sources', dirName)
  await mkdir(join(source, 'skills', skillName), { recursive: true })
  await writeFile(
    join(source, 'skills', skillName, 'SKILL.md'),
    `---\nname: ${skillName}\ndescription: ${body}\n---\n\n# ${skillName}\n`,
    'utf8',
  )
  await writeFile(join(source, 'skills', skillName, 'note.txt'), body, 'utf8')
  return source
}

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'edt-skill-parity-'))
  const gPaths = globalPaths(root)
  const projectPath = join(root, 'proj')
  await mkdir(projectPath, { recursive: true })
  const pPaths = projectPaths(root, projectPath)
  await mkdir(pPaths.skillsDir, { recursive: true })

  globalScope = {
    kind: 'global',
    install: input => installSkillsCore(input, gPaths),
    lockPath: gPaths.lockPath,
    skillsDir: gPaths.skillsDir,
    registryPath: gPaths.registryPath,
    historyPath: gPaths.historyPath,
  }
  projectScope = {
    kind: 'project',
    install: input => installSkillsToProject({ ...input, projectPath }, pPaths),
    lockPath: pPaths.lockPath,
    skillsDir: pPaths.skillsDir,
    projectPath,
    registryPath: pPaths.registryPath,
    historyPath: pPaths.historyPath,
  }
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

// 注意：标签必须与运行时状态解耦——`before()` 还没跑时 `globalScope` 是 undefined，
// 所以这里用静态字面量生成标题，而不是在模板里读对象。
const SCOPES = [
  { kind: 'global' as const, probe: () => globalScope },
  { kind: 'project' as const, probe: () => projectScope },
]

for (const { kind, probe } of SCOPES) {
  const get = probe

  test(`[${kind}] 首次安装：落盘、锁字段、registry、history 四处一致`, async () => {
    const scope = get()
    const source = await makeSource(`${scope.kind}-first`, 'alpha')
    const result = await scope.install({ input: source, names: ['alpha'] })

    assert.equal(result.status, 'ok')
    assert.deepEqual(result.installed, ['alpha'])
    assert.deepEqual(result.updated, [])
    assert.equal(await readFile(join(scope.skillsDir, 'alpha', 'note.txt'), 'utf8'), 'demo')

    const lock = JSON.parse(await readFile(scope.lockPath, 'utf8')) as {
      version: number
      skills: Record<string, Record<string, unknown>>
    }
    const entry = lock.skills.alpha
    assert.ok(entry, '锁里应有该技能')
    assert.equal(entry.sourceType, 'local')
    assert.equal(entry.skillPath, 'skills/alpha/SKILL.md')

    if (scope.kind === 'global') {
      // 全局锁：v3 + 远端树哈希 + 时间戳，且无尾换行
      assert.equal(lock.version, 3)
      assert.ok(entry.skillFolderHash, '全局锁写 skillFolderHash')
      assert.ok(entry.installedAt && entry.updatedAt, '全局锁写时间戳')
      const raw = await readFile(scope.lockPath, 'utf8')
      assert.ok(!raw.endsWith('\n'), '全局锁 CLI 不带尾换行')
    }
    else {
      // 项目锁：v1 + 本地内容哈希 + 项目相对来源
      assert.equal(lock.version, 1)
      assert.ok(entry.computedHash, '项目锁写 computedHash')
      const source2 = String(entry.source)
      assert.ok(!isAbsolute(source2), `项目锁来源应为相对路径，实际 ${source2}`)
      assert.equal(resolve(scope.projectPath!, source2), resolve(source))
      const raw = await readFile(scope.lockPath, 'utf8')
      assert.ok(raw.endsWith('\n') && raw.includes('\n  "skills"'), '项目锁两空格缩进 + 尾换行')
    }

    const registry = JSON.parse(await readFile(scope.registryPath, 'utf8')) as {
      scopes: Record<string, { records: Record<string, { state: string, baseline: { contentHash: string } }> }>
      groups: Record<string, unknown>
    }
    const record = Object.values(registry.scopes)[0].records.alpha
    assert.equal(record.state, 'installed')
    assert.ok(record.baseline.contentHash.length > 0)

    // 组键必须带 scope 前缀：`<scopeId>|sourceType:source@ref`。
    // 这条断言锁住一个曾经的回归——两套记账合并前，全局侧漏了 `global|` 前缀，
    // 导致 registry.groups 里同一个仓库出现两种键。
    // 注意：两个 scope 在本夹具里共用同一个 registry 文件，所以检查的是
    // 「每个键的前缀都是已登记的 scope」+「本次安装写了本 scope 的键」。
    const scopeIds = Object.keys(registry.scopes)
    const groupKeys = Object.keys(registry.groups)
    for (const key of groupKeys) {
      const prefix = key.split('|')[0]
      assert.ok(scopeIds.includes(prefix), `组键前缀必须是已登记 scope：${key}`)
    }
    assert.ok(
      groupKeys.some(key => key.includes(`${scope.kind}-first`)),
      `本次安装应写入对应来源的组键，实际 ${groupKeys.join(', ')}`,
    )

    const history = JSON.parse(await readFile(scope.historyPath, 'utf8')) as { entries: { action: string, names: string[] }[] }
    assert.equal(history.entries[0].action, 'install')
    assert.deepEqual(history.entries[0].names, ['alpha'])
  })

  test(`[${kind}] 同源重装：判为 update、保留 installedAt、旧目录进回收站`, async () => {
    const scope = get()
    const source = await makeSource(`${scope.kind}-update`, 'beta')
    const first = await scope.install({ input: source, names: ['beta'] })
    assert.equal(first.status, 'ok')

    const before = JSON.parse(await readFile(scope.lockPath, 'utf8')) as { skills: Record<string, Record<string, unknown>> }
    const installedAt = before.skills.beta.installedAt

    await writeFile(join(source, 'skills', 'beta', 'note.txt'), 'v2', 'utf8')
    const second = await scope.install({ input: source, names: ['beta'] })
    assert.equal(second.status, 'ok')
    assert.deepEqual(second.updated, ['beta'])
    assert.deepEqual(second.installed, [])
    assert.ok(second.trashRef, '覆盖前必须先入回收站')
    assert.equal(await readFile(join(scope.skillsDir, 'beta', 'note.txt'), 'utf8'), 'v2')

    if (scope.kind === 'global') {
      const after = JSON.parse(await readFile(scope.lockPath, 'utf8')) as { skills: Record<string, Record<string, unknown>> }
      assert.equal(after.skills.beta.installedAt, installedAt, '更新不应重置 installedAt')
    }
  })

  test(`[${kind}] 同名异源：两边都报 different-source 且不覆盖磁盘`, async () => {
    const scope = get()
    const first = await makeSource(`${scope.kind}-src-a`, 'gamma')
    await scope.install({ input: first, names: ['gamma'] })

    const second = join(root, 'sources', `${scope.kind}-src-b`)
    await mkdir(join(second, 'skills', 'gamma'), { recursive: true })
    await writeFile(join(second, 'skills', 'gamma', 'SKILL.md'), '---\nname: gamma\ndescription: other\n---\n', 'utf8')

    const conflict = await scope.install({ input: second, names: ['gamma'] })
    assert.equal(conflict.status, 'conflict')
    assert.equal(conflict.conflicts[0]?.reason, 'different-source')
    assert.equal(await readFile(join(scope.skillsDir, 'gamma', 'note.txt'), 'utf8'), 'demo', '冲突时磁盘不应被改动')
  })

  test(`[${kind}] 目标目录存在但不在锁里：两边都报 untracked-target`, async () => {
    const scope = get()
    const source = await makeSource(`${scope.kind}-untracked`, 'delta')
    // 手动放一个目录进 skillsDir，但不写锁
    await mkdir(join(scope.skillsDir, 'delta'), { recursive: true })
    await writeFile(join(scope.skillsDir, 'delta', 'SKILL.md'), '---\nname: delta\n---\n', 'utf8')

    const result = await scope.install({ input: source, names: ['delta'] })
    assert.equal(result.status, 'conflict')
    assert.equal(result.conflicts[0]?.reason, 'untracked-target')
  })
}
