/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
// 仓库缓存回归测试：用本地裸库当远端（无需网络），验证
// ①首次克隆落到 <host>/<owner>/<repo>；②再次命中不再克隆；③远端有新 commit 时原地更新；
// ④修剪能删超期项；⑤tmp 残留会被清掉。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdir, mkdtemp, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, before, test } from 'node:test'
import { promisify } from 'node:util'
import { cleanupTempDirs, configureRepoCache, ensureRepoClone, pruneRepoCache, repoCacheDir, repoCacheLocation } from '../backend/infra/git-cache.ts'

const execFileAsync = promisify(execFile)

/** 造一个真实 git 仓库（本地裸库当远端），验证克隆路径而不需要网络 */
async function makeGitRemote(skillName: string, body: string): Promise<string> {
  const work = await mkdtemp(join(tmpdir(), 'sm-git-work-'))
  const remote = await mkdtemp(join(tmpdir(), 'sm-git-remote-'))
  await execFileAsync('git', ['init', '--bare', remote])
  await execFileAsync('git', ['-C', work, 'init'])
  await execFileAsync('git', ['-C', work, 'config', 'user.email', 'test@example.com'])
  await execFileAsync('git', ['-C', work, 'config', 'user.name', 'Test'])
  const dir = join(work, 'skills', skillName)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), `---\nname: ${skillName}\ndescription: x\n---\n\n${body}\n`, 'utf8')
  await execFileAsync('git', ['-C', work, 'add', '.'])
  await execFileAsync('git', ['-C', work, 'commit', '-m', 'init'])
  await execFileAsync('git', ['-C', work, 'branch', '-M', 'main'])
  await execFileAsync('git', ['-C', work, 'remote', 'add', 'origin', remote])
  await execFileAsync('git', ['-C', work, 'push', 'origin', 'main'])
  return remote
}

let cacheRoot = ''

before(async () => {
  cacheRoot = await mkdtemp(join(tmpdir(), 'sm-repo-cache-'))
})

afterEach(() => {
  configureRepoCache(undefined)
})

test('目录映射：<host>/<owner>/<repo>，不是 hash', () => {
  assert.deepEqual(repoCacheLocation('https://github.com/mattpocock/skills.git'), {
    host: 'github.com',
    segments: ['mattpocock', 'skills'],
  })
  assert.deepEqual(repoCacheLocation('git@gitlab.example.com:team/tools.git'), {
    host: 'gitlab.example.com',
    segments: ['team', 'tools'],
  })
  assert.deepEqual(repoCacheLocation('ssh://git@host:2222/a/b.git'), {
    host: 'host',
    segments: ['a', 'b'],
  })
  assert.equal(repoCacheDir('/root', 'https://github.com/o/r.git'), join('/root', 'github.com', 'o', 'r'))
})

test('缓存：首次克隆落到 owner/repo，第二次命中不再克隆', async () => {
  const remote = await makeGitRemote('alpha', 'v1')
  configureRepoCache(cacheRoot)

  const first = await ensureRepoClone(remote, 'main')
  assert.equal(first.fromCache, false, '第一次必须真的克隆')
  assert.ok(first.commitSha, '应记录 commit sha')
  const skillFile = join(first.dir, 'skills', 'alpha', 'SKILL.md')
  assert.match(await readFile(skillFile, 'utf8'), /v1/)

  // 目录形状：local/<远端目录名>，没有 commit-<sha> 这一层
  const { host, segments } = repoCacheLocation(remote)
  assert.equal(first.dir, join(cacheRoot, host, ...segments))
  assert.equal(await stat(join(first.dir, '.git')).then(() => true, () => false), true, '应是一个 git 工作树')

  const before = await stat(skillFile)
  const second = await ensureRepoClone(remote, 'main')
  assert.equal(second.fromCache, true, '第二次必须命中缓存')
  assert.equal(second.dir, first.dir)
  assert.equal((await stat(skillFile)).mtimeMs, before.mtimeMs, '命中时不应重写工作树')
})

test('缓存：远端有新 commit 时原地更新同一个目录', async () => {
  const remote = await makeGitRemote('alpha', 'v1')
  configureRepoCache(cacheRoot)
  const first = await ensureRepoClone(remote, 'main')

  const work = await mkdtemp(join(tmpdir(), 'sm-git-work2-'))
  await execFileAsync('git', ['clone', remote, work])
  await execFileAsync('git', ['-C', work, 'config', 'user.email', 'test@example.com'])
  await execFileAsync('git', ['-C', work, 'config', 'user.name', 'Test'])
  await writeFile(join(work, 'skills', 'alpha', 'SKILL.md'), '---\nname: alpha\n---\n\nv2\n', 'utf8')
  await execFileAsync('git', ['-C', work, 'add', '.'])
  await execFileAsync('git', ['-C', work, 'commit', '-m', 'v2'])
  await execFileAsync('git', ['-C', work, 'push', 'origin', 'HEAD:main'])

  const second = await ensureRepoClone(remote, 'main')
  assert.equal(second.fromCache, false, '远端变了必须更新')
  assert.equal(second.dir, first.dir, '目录不变（一个仓库一个目录）')
  assert.notEqual(second.commitSha, first.commitSha)
  assert.match(await readFile(join(second.dir, 'skills', 'alpha', 'SKILL.md'), 'utf8'), /v2/)
})

test('tmp 残留：`.tmp-*` 是克隆中断留下的半成品，会被清掉', async () => {
  const parent = await mkdtemp(join(tmpdir(), 'sm-repo-tmp-'))
  const stale = join(parent, '.tmp-skills')
  const keep = join(parent, 'skills')
  await mkdir(stale, { recursive: true })
  await mkdir(keep, { recursive: true })

  const removed = await cleanupTempDirs(parent)

  assert.equal(removed, 1, '只清 .tmp-*，正式目录不动')
  assert.equal(await stat(stale).then(() => true, () => false), false)
  assert.equal(await stat(keep).then(() => true, () => false), true)
})

test('缓存修剪：未访问超期的仓库被删除', async () => {
  const remote = await makeGitRemote('alpha', 'v1')
  configureRepoCache(cacheRoot)
  const hit = await ensureRepoClone(remote, 'main')

  // maxAgeDays: -1 → 任何正的时间差都算超期
  const result = await pruneRepoCache({ maxAgeDays: -1 })
  assert.ok(result.removed >= 1, '应删除超期缓存')
  assert.equal(await stat(hit.dir).then(() => true, () => false), false, '仓库目录应被删掉')
})
