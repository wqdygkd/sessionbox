/* eslint-disable test/no-import-node-test */
import type { Inventory } from '../shared/skill-manager.ts'
import { strict as assert } from 'node:assert'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, test } from 'node:test'
import { installSkillsCore } from '../backend/services/installer-core.ts'
import { hasLibraryEntry, listLibraryEntries, publishToLibrary, seedLibraryFromInventory } from '../backend/services/skill-library.ts'

let root = ''

before(async () => {
  root = await mkdtemp(join(tmpdir(), 'edt-skill-library-'))
})

after(async () => {
  await rm(root, { recursive: true, force: true })
})

async function makeSkill(dir: string, name: string, body = 'v1'): Promise<void> {
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: demo\n---\n\n# ${name}\n${body}\n`, 'utf8')
}

function inventoryOf(skillsDir: string, skills: Array<{ name: string, disabled?: boolean }>): Inventory {
  return {
    scannedAt: new Date().toISOString(),
    scopes: [{
      scope: {
        id: 'global',
        kind: 'global',
        label: '全局',
        skillsDir,
        lockPath: join(skillsDir, '..', '.skill-lock.json'),
        lockState: 'ok',
      },
      groups: [],
      skills: skills.map(skill => ({
        key: `global|${skill.name}`,
        name: skill.name,
        dirName: skill.name,
        scopeId: 'global',
        origin: { sourceType: 'local', source: skillsDir, skillPath: 'SKILL.md' },
        state: 'ok',
        stateReasons: [],
        installMode: 'copy',
        localModified: false,
        disabled: Boolean(skill.disabled),
        tracked: true,
        forked: false,
      })),
      summary: {} as never,
      diagnostics: [],
    }],
  } as unknown as Inventory
}

test('发布进底座：内容落盘并带 meta', async () => {
  const libraryRoot = join(root, 'a', 'library')
  const source = join(root, 'a', 'src', 'alpha')
  await makeSkill(source, 'alpha', 'hello')

  const entry = await publishToLibrary(libraryRoot, 'alpha', source, { source: 'o/r', contentHash: 'h1' })

  assert.equal(entry, join(libraryRoot, 'alpha'))
  assert.match(await readFile(join(entry, 'SKILL.md'), 'utf8'), /hello/)
  const meta = JSON.parse(await readFile(join(entry, '.skill-manager-meta.json'), 'utf8'))
  assert.equal(meta.name, 'alpha')
  assert.equal(meta.contentHash, 'h1')
  assert.deepEqual(await listLibraryEntries(libraryRoot), ['alpha'])
})

test('重复发布：底座被整体替换，不残留上一版文件', async () => {
  const libraryRoot = join(root, 'b', 'library')
  const source = join(root, 'b', 'src', 'alpha')
  await makeSkill(source, 'alpha', 'v1')
  await writeFile(join(source, 'old-only.txt'), 'stale', 'utf8')
  await publishToLibrary(libraryRoot, 'alpha', source, {})

  await rm(join(source, 'old-only.txt'))
  await makeSkill(source, 'alpha', 'v2')
  await publishToLibrary(libraryRoot, 'alpha', source, {})

  assert.match(await readFile(join(libraryRoot, 'alpha', 'SKILL.md'), 'utf8'), /v2/)
  await assert.rejects(readFile(join(libraryRoot, 'alpha', 'old-only.txt'), 'utf8'))
})

test('安装从底座复制：目标是底座内容的副本，不是 staging 直出', async () => {
  const libraryRoot = join(root, 'c', 'library')
  const skillsDir = join(root, 'c', 'global', 'skills')
  const source = join(root, 'c', 'src', 'alpha')
  await makeSkill(source, 'alpha', 'from-base')

  const result = await installSkillsCore(
    { input: source, names: ['alpha'] },
    {
      skillsDir,
      lockPath: join(root, 'c', 'global', '.skill-lock.json'),
      trashRoot: join(root, 'c', 'trash'),
      registryPath: join(root, 'c', 'config', 'registry.json'),
      historyPath: join(root, 'c', 'config', 'history.json'),
      stagingRoot: join(root, 'c', 'cache', 'staging'),
      libraryRoot,
    },
  )

  assert.equal(result.status, 'ok')
  assert.equal(await hasLibraryEntry(libraryRoot, 'alpha'), true)
  const installed = await readFile(join(skillsDir, 'alpha', 'SKILL.md'), 'utf8')
  const base = await readFile(join(libraryRoot, 'alpha', 'SKILL.md'), 'utf8')
  assert.match(installed, /from-base/)
  // 目标里不应带底座的 meta 文件（meta 只属于底座）
  assert.equal(installed, base)
})

test('同一技能装到全局与项目：两处内容都来自同一份底座', async () => {
  const libraryRoot = join(root, 'd', 'library')
  const source = join(root, 'd', 'src', 'alpha')
  await makeSkill(source, 'alpha', 'shared-base')
  await publishToLibrary(libraryRoot, 'alpha', source, {})

  const globalDir = join(root, 'd', 'global', 'skills')
  const projectDir = join(root, 'd', 'project', '.agents', 'skills')
  const { copyTreeSafe } = await import('../backend/infra/executor.ts')
  await copyTreeSafe(join(libraryRoot, 'alpha'), join(globalDir, 'alpha'))
  await copyTreeSafe(join(libraryRoot, 'alpha'), join(projectDir, 'alpha'))

  assert.equal(
    await readFile(join(globalDir, 'alpha', 'SKILL.md'), 'utf8'),
    await readFile(join(projectDir, 'alpha', 'SKILL.md'), 'utf8'),
  )
})

test('补种：技能根有、底座没有的补进去；底座已有的不被覆盖', async () => {
  const libraryRoot = join(root, 'e', 'library')
  const skillsDir = join(root, 'e', 'skills')
  await makeSkill(join(skillsDir, 'alpha'), 'alpha', 'deployed-alpha')
  await makeSkill(join(skillsDir, 'beta'), 'beta', 'deployed-beta')
  // alpha 底座里已有「更权威」的版本，补种不能覆盖它
  const authoritative = join(root, 'e', 'src', 'alpha')
  await makeSkill(authoritative, 'alpha', 'authoritative')
  await publishToLibrary(libraryRoot, 'alpha', authoritative, {})

  const result = await seedLibraryFromInventory(inventoryOf(skillsDir, [{ name: 'alpha' }, { name: 'beta' }]), libraryRoot)

  assert.equal(result.seeded, 1)
  assert.match(await readFile(join(libraryRoot, 'alpha', 'SKILL.md'), 'utf8'), /authoritative/)
  assert.match(await readFile(join(libraryRoot, 'beta', 'SKILL.md'), 'utf8'), /deployed-beta/)
})

test('禁用技能与缺失目录：补种跳过，不造空底座', async () => {
  const libraryRoot = join(root, 'f', 'library')
  const skillsDir = join(root, 'f', 'skills')
  const result = await seedLibraryFromInventory(
    inventoryOf(skillsDir, [{ name: 'ghost' }, { name: 'gamma', disabled: true }]),
    libraryRoot,
  )

  assert.equal(result.seeded, 0)
  assert.equal(result.skipped, 2)
  assert.deepEqual(await listLibraryEntries(libraryRoot), [])
})
