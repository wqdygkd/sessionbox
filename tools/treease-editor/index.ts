import { defineTool } from '../../renderer/shared/tool/defineTool'

// 编辑器本体是上游 Treease 官方 web 构建产物（vendor/treease，本地克隆不入库），
// 由本工具后端托管在回环端口上并用 webview 承载。构建与内置方式见 docs/treease-editor.md。
const tool = defineTool({
  id: 'treease-editor',
  name: 'Treease 编辑器',
  description: '结构化文本工作区（JSON / YAML / TOML / CSV）：源码与树图同屏，支持格式化、比较、yq 查询与多格式导出',
  version: '1.3.0',
  icon: 'treease',
  category: { key: 'dev', name: '开发工具' },
  keywords: ['treease', 'editor', 'tree', '树形', '编辑器', 'json', 'yaml', 'toml', 'csv', 'yq'],
  // 编辑器跑在 webview + 回环站点里：网页预览既无 preload 也无 webview，不声明 web
  supportedTargets: ['win', 'mac'],
  requiresBundledSite: true,
  bundledSite: 'treease',
  createdAt: '2026-09-22',
  route: {
    path: 'treease-editor',
    name: 'tool-treease-editor',
    component: () => import('./renderer/pages/TreeaseEditorPage.vue'),
    meta: { toolId: 'treease-editor', title: 'Treease 编辑器' },
  },
})

export default tool
