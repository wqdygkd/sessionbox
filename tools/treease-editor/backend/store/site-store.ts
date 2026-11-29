// 站点定位：产物在哪、入口文件叫什么。整个工具只有这一处判断「开发态还是安装包」。
//
// 站点产物不随仓库分发（vendor/treease 是本地克隆；安装包靠 after-pack 复制到 resources），
// 因此这里的判据是「文件真的在」，缺失时由 site-service 转成可执行提示。
import { existsSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { app } from 'electron'
import { TREEASE_SITE_DIR_NAME, TREEASE_SITE_ENTRY_FILE } from '../../shared/treease.ts'

export function resolveTreeaseSiteRoot(): string {
  // 打包态读安装包内置产物（after-pack 写入 resources/treease）；开发态读仓库里的 vendor 构建产物
  return app.isPackaged
    ? path.join(process.resourcesPath, TREEASE_SITE_DIR_NAME)
    : path.join(app.getAppPath(), 'vendor', TREEASE_SITE_DIR_NAME, 'apps', 'web', 'build')
}

export function hasTreeaseSite(rootDir: string): boolean {
  // 入口壳就是判据：它缺失时 `/` 无文档可服务，webview 只会白屏
  return existsSync(path.join(rootDir, TREEASE_SITE_ENTRY_FILE))
}
