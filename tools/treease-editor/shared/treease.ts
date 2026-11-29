// Treease 编辑器的共享常量与类型（renderer ↔ 主进程 backend）。
//
// 编辑器本体是 vendor/treease 的官方 web 构建产物，由本工具后端托管在固定回环端口上
// （构建与内置见 docs/treease-editor.md）。这里只放两端都要用的东西。

/**
 * 固定端口：origin 必须稳定——treease 把界面设置存在该 origin 的 IndexedDB 里。
 * 刻意不做端口扫描：占用时直接报错，比「悄悄换端口 = 悄悄换站点」更容易排查。
 */
export const TREEASE_SITE_PORT = 34300

/** 工具打开时落在编辑器上：内置的是 editor-only 变体，编辑器挂在根路由（没有 `/editor`） */
export const TREEASE_SITE_ENTRY_PATH = '/'

/** 站点根目录名：打包态在 `resources/treease`，开发态在 `vendor/treease/apps/web/build` */
export const TREEASE_SITE_DIR_NAME = 'treease'

/**
 * adapter-static 的 SPA 兜底页：根路由 `prerender = false`，所以 `/` 不是预渲染 HTML，
 * 而是这份 app shell（浏览器里按 URL 装路由）。上游已把 fallback 从 `200.html` 改成 `index.html`。
 */
export const TREEASE_SITE_ENTRY_FILE = 'index.html'

/** 托管站点状态：页面据此决定渲染 webview 还是给出可执行的修复提示 */
export interface TreeaseSiteInfo {
  ready: boolean
  /** 形如 http://127.0.0.1:34300/；未就绪时 null */
  url: string | null
  /** 起不来时的可执行原因（缺构建产物、端口被占用），否则 null */
  error: string | null
}
