import type { AsyncComponentLoader, Component } from 'vue'
import type { RouteRecordRaw } from 'vue-router'
import type { IconName } from '../components/ui/icons'

export type ToolClientTarget = 'web' | 'win' | 'mac' | 'linux'

export interface ToolCategory {
  key: string
  name: string
}

/** 工具定义输入：component 可以是同步组件、异步加载器或异步组件包装结果 */
export type ToolRouteComponentInput = Component | AsyncComponentLoader

export interface ToolDefinition {
  id: string
  name: string
  description: string
  version: string
  /** 工具 logo 图标（icons.ts 图标名，展示在主页卡片头像内） */
  icon: IconName
  category: ToolCategory
  keywords: readonly string[]
  supportedTargets: readonly ToolClientTarget[]
  createdAt?: string
  isNew: boolean
  disabled?: boolean
  /** 仅未打包的开发形态可用（依赖仓库内未随安装包发布的资源） */
  devOnly?: boolean
  /** 安装包必须内置本地站点才可用；未内置时安装版隐藏 */
  requiresBundledSite?: boolean
  /**
   * 站点标识（配合 requiresBundledSite）：主进程按启动参数上报「本安装包内置了哪些站点」，
   * 缺了对应标识就在安装版隐藏该工具。构建期由 `scripts/after-pack.mjs` 决定谁被内置。
   */
  bundledSite?: string
  route: Omit<RouteRecordRaw, 'children'> & {
    path: string
    name: string
    /** 经 defineTool 统一包装为异步组件（工具页按需加载，不进主包） */
    component: Component
    meta?: { toolId?: string, title?: string }
  }
  /** 工具内子路由：拍平为 `/tools/<工具>/<子路径>`；声明后主路由重定向到第一个子路由 */
  subRoutes?: ToolSubRoute[]
}

/** 工具定义的输入形态：component 允许同步组件或异步加载器，由 defineTool 统一包装 */
export type ToolDefinitionInput = Omit<ToolDefinition, 'route' | 'isNew'> & {
  route: Omit<ToolDefinition['route'], 'component'> & {
    component: ToolRouteComponentInput
  }
}

/** 工具子路由（页签 / 列表分类等深链）：component 与 meta.toolId 继承自主路由 */
export interface ToolSubRoute {
  /** 相对工具根路径，如 'status' / 'rules/redirect' */
  path: string
  name: string
  meta?: { toolId?: string, title?: string }
}
