// electron-builder afterPack：把本机第三方前端（tweb / treease）内置进安装包。
//
// 为什么不用 extraResources：CI 上没有 vendor/ 下的产物（未跟踪的本地产物），
// extraResources 的 from 缺失会让打包直接失败；这里缺失时只 warn，安装包照常产出。
// 运行时由各工具自己的 site-service 读取：打包态 `process.resourcesPath/<name>`。
import { cp, mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import process from 'node:process'

async function exists(target) {
  try {
    await stat(target)
    return true
  } catch {
    return false
  }
}

/** 内置项：sourceRoot 相对仓库根，probe 是「产物齐了」的判据文件 */
const BUNDLED_SITES = [
  {
    name: 'tweb',
    sourceRoot: path.join('vendor', 'tweb'),
    probe: path.join('dist', 'index.html'),
    entries: ['dist', 'public'],
    // 缺产物时哪个工具不可用（只用于日志，隐藏逻辑由 electron/main.ts 的启动参数承担）
    consumer: 'tweb-cache',
  },
  {
    name: 'treease',
    // 官方 web 构建产物：TREEASE_E2E=true 走 adapter-static，输出在 apps/web/build
    sourceRoot: path.join('vendor', 'treease', 'apps', 'web'),
    probe: path.join('build', 'index.html'),
    entries: ['build'],
    consumer: 'treease-editor',
  },
]

export default async function afterPack(context) {
  const projectDir = context.packager?.projectDir ?? process.cwd()
  const resourcesDir = context.electronPlatformName === 'darwin'
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, 'Contents', 'Resources')
    : path.join(context.appOutDir, 'resources')

  for (const site of BUNDLED_SITES) {
    const sourceRoot = path.join(projectDir, site.sourceRoot)
    const probePath = path.join(sourceRoot, site.probe)
    if (!await exists(probePath)) {
      console.warn(
        `[after-pack] 未找到 ${path.join(site.sourceRoot, site.probe)}，安装包不内置 ${site.name} 站点`
        + `（安装版将隐藏 ${site.consumer}）`,
      )
      continue
    }

    // treease 的产物目录叫 build，装进安装包后统一按站点名扁平化：resources/treease/index.html
    const targetRoot = path.join(resourcesDir, site.name)
    for (const entry of site.entries) {
      const from = path.join(sourceRoot, entry)
      if (!await exists(from)) continue
      const to = site.entries.length === 1 ? targetRoot : path.join(targetRoot, entry)
      await rm(to, { recursive: true, force: true })
      await mkdir(path.dirname(to), { recursive: true })
      // sourcemap 只有开发调试用；内置进安装包会平白多出上百 MB
      await cp(from, to, { recursive: true, filter: file => !file.endsWith('.map') })
    }
    console.log(`[after-pack] ${site.name} 站点已内置：${targetRoot}`)
  }
}
