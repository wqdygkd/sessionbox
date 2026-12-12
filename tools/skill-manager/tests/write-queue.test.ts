/* eslint-disable test/no-import-node-test -- 使用 Node 内置 test runner，避免新增 Vitest 依赖 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { isWriteLeaseHeld, withWriteLease, WriteLeaseError } from '../backend/infra/write-queue.ts'

async function tempLockPath(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 'skill-manager-wq-'))
  return join(dir, 'config', 'skill-manager', '.write.lock')
}

test('写租约：并发任务严格串行，不交错', async () => {
  const lockPath = await tempLockPath()
  const events: string[] = []

  const task = (name: string, delay: number) => withWriteLease(name, async () => {
    events.push(`${name}:enter`)
    await new Promise(resolve => setTimeout(resolve, delay))
    events.push(`${name}:leave`)
    return name
  }, { lockPath })

  const results = await Promise.all([task('a', 25), task('b', 5), task('c', 1)])

  assert.deepEqual(results, ['a', 'b', 'c'])
  // 串行的判据：每个 leave 之后才能出现下一个 enter
  assert.deepEqual(events, ['a:enter', 'a:leave', 'b:enter', 'b:leave', 'c:enter', 'c:leave'])
})

test('写租约：持有时留下锁文件，结束后删除', async () => {
  const lockPath = await tempLockPath()
  let seen: string | null = null

  await withWriteLease('probe', async () => {
    assert.equal(isWriteLeaseHeld(), true)
    seen = await readFile(lockPath, 'utf8')
  }, { lockPath })

  assert.ok(seen, '任务执行期间应能读到锁文件')
  const payload = JSON.parse(seen!) as { pid: number, label: string }
  assert.equal(payload.label, 'probe')
  assert.equal(typeof payload.pid, 'number')
  assert.equal(isWriteLeaseHeld(), false)
  assert.equal(existsSync(lockPath), false, '任务结束后必须释放锁')
})

test('写租约：任务抛错也要释放锁，并让排队任务继续', async () => {
  const lockPath = await tempLockPath()

  await assert.rejects(
    withWriteLease('boom', async () => {
      throw new Error('nope')
    }, { lockPath }),
    /nope/,
  )
  assert.equal(existsSync(lockPath), false)

  const value = await withWriteLease('after', async () => 42, { lockPath })
  assert.equal(value, 42)
})

test('写租约：嵌套调用直接拒绝（避免无法判定谁释放）', async () => {
  const lockPath = await tempLockPath()

  await withWriteLease('outer', async () => {
    const error = await withWriteLease('inner', async () => 1, { lockPath }).catch(err => err)
    assert.ok(error instanceof WriteLeaseError)
    assert.equal((error as WriteLeaseError).code, 'reentry')
  }, { lockPath })

  assert.equal(existsSync(lockPath), false)
})

test('写租约：过期残留锁可接管（崩溃恢复）', async () => {
  const lockPath = await tempLockPath()
  const { mkdir } = await import('node:fs/promises')
  const { dirname } = await import('node:path')
  await mkdir(dirname(lockPath), { recursive: true })
  // 别的进程、很久以前留下的锁
  await writeFile(lockPath, JSON.stringify({ pid: 99999, label: 'ghost', at: Date.now() - 60_000 }), 'utf8')

  const value = await withWriteLease('takeover', async () => 'ok', { lockPath })
  assert.equal(value, 'ok')
  assert.equal(existsSync(lockPath), false)
})
