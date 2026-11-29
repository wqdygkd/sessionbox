// treease 站点的静态服务器：把官方构建产物喂给 webview。
//
// 为什么必须有 HTTP 而不能 file://：主进程的 will-attach-webview 只放行 http(s)；
// 且编辑器要跑 Web Worker（Monaco / wasm 运行时）与 IndexedDB，两者都需要真实 origin。
// 没有 Range / HEAD / 写接口——纯 SPA 静态资源，上游也不回写。
import type { IncomingMessage, ServerResponse } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import http from 'node:http'
import path from 'node:path'
import { logger } from '../../../../backend/utils/logger.ts'
import { cacheControlFor, contentTypeFor, resolveSiteCandidates } from './site-semantics.ts'

async function resolveExistingFile(rootDir: string, urlPath: string): Promise<string | null> {
  const candidates = resolveSiteCandidates(urlPath)
  if (!candidates) return null
  for (const candidate of candidates) {
    const filePath = path.resolve(rootDir, candidate)
    try {
      if ((await stat(filePath)).isFile()) return filePath
    } catch {
      // 继续试下一个候选
    }
  }
  return null
}

/** Host 只认回环地址：挡住「远程页面把 127.0.0.1 当代理」与 DNS rebinding */
function isLoopbackHost(hostHeader: string | undefined, port: number): boolean {
  const host = (hostHeader ?? '').trim().toLowerCase()
  return host === `127.0.0.1:${port}` || host === `localhost:${port}` || host === `[::1]:${port}`
}

async function serveFile(rootDir: string, port: number, request: IncomingMessage, response: ServerResponse): Promise<void> {
  if (!isLoopbackHost(request.headers.host, port)) {
    response.writeHead(421).end()
    return
  }
  const urlPath = (() => {
    try {
      return new URL(request.url ?? '/', `http://127.0.0.1:${port}`).pathname
    } catch {
      return null
    }
  })()
  if (urlPath === null) {
    response.writeHead(400).end()
    return
  }

  const filePath = await resolveExistingFile(rootDir, urlPath)
  if (!filePath) {
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not found')
    return
  }

  const details = await stat(filePath)
  response.writeHead(200, {
    'Content-Type': contentTypeFor(filePath),
    'Cache-Control': cacheControlFor(filePath),
    'Content-Length': String(details.size),
  })
  createReadStream(filePath).pipe(response)
}

export interface TreeaseSiteServer {
  url: string
  stop: () => Promise<void>
}

/** 只绑 127.0.0.1 的固定端口；被占用时抛错，由上层转成可读提示 */
export function startTreeaseSite(rootDir: string, port: number): Promise<TreeaseSiteServer> {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      serveFile(rootDir, port, request, response).catch((error: unknown) => {
        logger.warn('treease site request failed', { error: (error as Error).message })
        if (!response.headersSent) response.writeHead(500)
        response.end()
      })
    })

    server.once('error', (error: NodeJS.ErrnoException) => {
      reject(error.code === 'EADDRINUSE'
        ? new Error(`端口 ${port} 已被占用：关掉占用它的程序，或在 docs/treease-editor.md 里改端口后重试`)
        : error)
    })

    server.listen(port, '127.0.0.1', () => resolve({
      url: `http://127.0.0.1:${port}`,
      stop: () => new Promise<void>((done) => {
        server.close(() => done())
        // webview 的 keep-alive 会拖住 close，兜底直接断开
        server.closeAllConnections?.()
      }),
    }))
  })
}
