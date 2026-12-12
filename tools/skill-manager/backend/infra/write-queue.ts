// 写操作串行化：进程内队列 + 跨进程 `.write.lock`。
//
// 为什么需要两层：
// - 进程内：两个 IPC 写通道可以并发进入（应用双开不在考虑范围内时也成立），
//   而它们都会「读锁 → 改 → 写锁」，交错执行会 last-writer-wins 丢更新。
// - 跨进程：装好的 everydaytool 与 `pnpm dev` 是两份 userData（见 AGENTS.md），
//   但同一形态仍可能双开，或者用户另开一个窗口；`.write.lock` 用 O_EXCL 抢，
//   过期（10s）视为残留并接管。
//
// **它不是与 skills CLI 的互斥手段**：CLI 不认我们的锁文件。与 CLI 的并发仍然只能靠
// 写锁前的 `expectedRaw` 指纹复检（见 project-lock.ts / installer-core.ts）。这里只保证
// 本应用自己的写操作不互相踩。
import { mkdir, open, readFile, rm } from 'node:fs/promises'
import { dirname } from 'node:path'
import process from 'node:process'

const LOCK_FILE = '.write.lock'
/** 持有者崩溃后残留的锁，超过这个时长视为可接管 */
const STALE_MS = 10_000
/** 抢锁重试间隔与上限（应大于一次正常安装事务的耗时量级，但不能无限等） */
const RETRY_INTERVAL_MS = 60
const MAX_WAIT_MS = 30_000

export interface WriteLease {
  label: string
  acquiredAt: number
}

export class WriteLeaseError extends Error {
  code: 'reentry' | 'timeout' | 'io'

  constructor(code: WriteLeaseError['code'], message: string) {
    super(message)
    this.name = 'WriteLeaseError'
    this.code = code
  }
}

interface LockPayload {
  pid: number
  label: string
  at: number
}

/** 锁文件名（真正的路径由 infra/paths.ts 解析，本模块不依赖 Electron） */
export function getWriteLockFileName(): string {
  return LOCK_FILE
}

// 进程内串行：后到的任务排队，前一个结束（无论成功失败）才轮到它。
let queue: Promise<unknown> = Promise.resolve()
// 当前是否有任务正在持有租约。用于拒绝嵌套调用——嵌套会让「谁该释放锁」无法判定。
let holding = false

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms)
  })
}

async function readLockPayload(lockPath: string): Promise<LockPayload | null> {
  try {
    const raw = await readFile(lockPath, 'utf8')
    const parsed = JSON.parse(raw) as Partial<LockPayload>
    if (typeof parsed?.at !== 'number') return null
    return { pid: typeof parsed.pid === 'number' ? parsed.pid : -1, label: String(parsed.label ?? ''), at: parsed.at }
  }
  catch {
    return null
  }
}

async function tryTake(lockPath: string, label: string): Promise<boolean> {
  try {
    const handle = await open(lockPath, 'wx')
    try {
      await handle.writeFile(JSON.stringify({ pid: process.pid, label, at: Date.now() } satisfies LockPayload, null, 2))
    }
    finally {
      await handle.close()
    }
    return true
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      throw new WriteLeaseError('io', `无法创建写入锁：${(error as Error).message}`)
    }
    return false
  }
}

/** 残留锁接管：持有者已退出（或超时）时删掉重抢一次。 */
async function takeoverIfStale(lockPath: string): Promise<boolean> {
  const payload = await readLockPayload(lockPath)
  // 读不出来（半写状态）也按残留处理，否则会永久卡死
  if (!payload) {
    await rm(lockPath, { force: true }).catch(() => {})
    return true
  }
  // 同一进程的残留（上一个任务异常退出）直接接管，不等待
  if (payload.pid === process.pid) {
    await rm(lockPath, { force: true }).catch(() => {})
    return true
  }
  if (Date.now() - payload.at < STALE_MS) return false
  await rm(lockPath, { force: true }).catch(() => {})
  return true
}

async function acquire(lockPath: string, label: string): Promise<WriteLease> {
  await mkdir(dirname(lockPath), { recursive: true })
  const deadline = Date.now() + MAX_WAIT_MS
  for (;;) {
    if (await tryTake(lockPath, label)) {
      return { label, acquiredAt: Date.now() }
    }
    if (await takeoverIfStale(lockPath)) continue
    if (Date.now() > deadline) {
      const holder = await readLockPayload(lockPath)
      throw new WriteLeaseError('timeout', holder
        ? `另一个技能管理操作正在进行（${holder.label || '未知操作'}），请稍后重试`
        : '等待写入锁超时，请稍后重试')
    }
    await sleep(RETRY_INTERVAL_MS)
  }
}

async function release(lockPath: string): Promise<void> {
  await rm(lockPath, { force: true }).catch(() => {})
}

/**
 * 在写租约内执行一次写操作。**不要嵌套调用**：内层会直接抛 `reentry`。
 * `lockPath` 由调用方（infra/paths.ts）解析后传入——本模块不碰 Electron 数据目录，
 * 这样它可以被测试直接以临时目录驱动。
 */
export function withWriteLease<T>(
  label: string,
  task: (lease: WriteLease) => Promise<T> | T,
  options: { lockPath: string },
): Promise<T> {
  if (holding) {
    return Promise.reject(new WriteLeaseError('reentry', `写操作不能嵌套：${label}`))
  }
  const lockPath = options.lockPath

  const run = async (): Promise<T> => {
    const lease = await acquire(lockPath, label)
    holding = true
    try {
      return await task(lease)
    }
    finally {
      holding = false
      await release(lockPath)
    }
  }

  // 排队：前一个任务失败不影响后一个（这里不传播拒绝，只在返回值上传播）
  const next = queue.then(run, run)
  queue = next.then(() => undefined, () => undefined)
  return next
}

/** 仅供诊断与测试：当前是否持有租约 */
export function isWriteLeaseHeld(): boolean {
  return holding
}
