// 静态站点的 HTTP 语义（纯函数，无 Node / Electron 依赖）：MIME、路径解析、缓存口径。
//
// 单独成文件不是为了分层，而是为了能脱离 Electron 直接自检——这里每条规则错了都只表现为
// 「webview 白屏」：MIME 错 → wasm 拒绝实例化；路径错 → 越界或 404；缓存错 → 拿旧壳。
import { TREEASE_SITE_ENTRY_FILE } from '../../shared/treease.ts'

const MIME_TYPES: Record<string, string> = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp4': 'video/mp4',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  // wasm 必须走 application/wasm：Chrome 拒绝用错误 MIME 的响应做流式实例化
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.xml': 'application/xml; charset=utf-8',
}

export function contentTypeFor(filePath: string): string {
  return MIME_TYPES[filePath.slice(filePath.lastIndexOf('.')).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * URL → 站点内候选文件，按顺序试：`x` → `x.html` → `x/index.html`，都不存在就用 SPA 兜底页。
 * 返回相对路径数组；越界（`..`、盘符、NUL、坏转义）返回 null，调用方回 400。
 */
export function resolveSiteCandidates(urlPath: string): string[] | null {
  if (urlPath.includes('\0')) return null
  const decoded = (() => {
    try {
      return decodeURIComponent(urlPath)
    } catch {
      return null
    }
  })()
  if (decoded === null) return null

  // 反斜杠在 URL 里不是分隔符，但 Windows 的 path 会当成分隔符——先归一化再判越界
  const relative = decoded.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/{2,}/g, '/').replace(/\/$/, '')
  if (relative.split('/').includes('..') || /^[a-z]:/i.test(relative)) return null

  if (relative === '') return [TREEASE_SITE_ENTRY_FILE]
  const lastSegment = relative.slice(relative.lastIndexOf('/') + 1)
  // 末段是「.ext」形态才当静态文件，否则当页面路由（`/tutorial/1.0/intro` 仍按页面走）
  if (/\.[a-z0-9]{1,8}$/i.test(lastSegment)) return [relative]
  return [`${relative}.html`, `${relative}/index.html`, TREEASE_SITE_ENTRY_FILE]
}

/**
 * 缓存口径按「实际服务的文件」判定，不按请求路径：`/` 命中的是 app shell（index.html），
 * 按请求路径判就会给壳套上缓存，重建站点后 webview 仍拿旧壳。
 */
export function cacheControlFor(filePath: string): string {
  // 入参是 path.resolve 出来的平台路径：Windows 下是反斜杠，直接用 '/_app/immutable/' 判会永远失配
  const normalized = filePath.replace(/\\/g, '/')
  if (normalized.toLowerCase().endsWith('.html')) return 'no-store'
  // SvelteKit 的 hashed 产物目录：内容哈希进文件名，可以永久缓存
  return normalized.includes('/_app/immutable/') ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
}
