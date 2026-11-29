/* eslint-disable test/no-import-node-test -- Node 内置 test runner */
// 只锁三条「错了就白屏」的规则：SPA 兜底、wasm 的 MIME、HTML 不被缓存。
// 逻辑全在无 Electron 依赖的纯模块里，所以能直接跑。
import assert from 'node:assert/strict'
import test from 'node:test'
import { cacheControlFor, contentTypeFor, resolveSiteCandidates } from '../backend/site/site-semantics.ts'

test('/ 命中入口壳，未知路由落到同一个壳，越界路径直接拒绝', () => {
  assert.deepEqual(resolveSiteCandidates('/'), ['index.html'])
  assert.deepEqual(resolveSiteCandidates('/no-such-route'), ['no-such-route.html', 'no-such-route/index.html', 'index.html'])
  assert.deepEqual(resolveSiteCandidates('/_app/immutable/assets/core.B_NHarTq.wasm'), ['_app/immutable/assets/core.B_NHarTq.wasm'])
  assert.equal(resolveSiteCandidates('/../../etc/passwd'), null)
  assert.equal(resolveSiteCandidates('/..\\..\\secret'), null)
})

test('wasm 必须是 application/wasm，否则 Chrome 拒绝实例化', () => {
  assert.equal(contentTypeFor('/x/core.B_NHarTq.wasm'), 'application/wasm')
  assert.equal(contentTypeFor('/x/a.js'), 'text/javascript; charset=utf-8')
})

test('HTML 一律不缓存，哈希产物才可以永久缓存', () => {
  // / 命中的是入口壳：按「实际文件」判，按请求路径判会把壳缓存住
  assert.equal(cacheControlFor('/site/index.html'), 'no-store')
  assert.equal(cacheControlFor('/site/_app/immutable/chunks/a.js'), 'public, max-age=31536000, immutable')
  // 真实入参是 path.resolve 的平台路径：Windows 反斜杠也要命中 immutable
  assert.equal(cacheControlFor('E:\\site\\_app\\immutable\\chunks\\a.js'), 'public, max-age=31536000, immutable')
})
