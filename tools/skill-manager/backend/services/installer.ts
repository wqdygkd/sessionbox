import type { InstallResult, InstallSkillsRequest, ProgressHooks } from '../../shared/skill-manager.ts'
import type { InstallPaths } from './installer-core.ts'
import type { ProjectInstallPaths } from './project-installer.ts'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { resolveLayerPath } from '../../../../backend/utils/data-layers.ts'
import { getGlobalLockPath } from '../core/locks/global-lock.ts'
import { getProjectLockPath } from '../core/locks/project-lock.ts'
import { cleanupStaleInstallArtifacts as cleanupCore, installSkillsCore } from './installer-core.ts'
import { installSkillsToProject } from './project-installer.ts'

export type { InstallPaths } from './installer-core.ts'
export type { ProjectInstallPaths } from './project-installer.ts'

export function getDefaultInstallPaths(): InstallPaths {
  return {
    skillsDir: join(homedir(), '.agents', 'skills'),
    lockPath: getGlobalLockPath(),
    trashRoot: resolveLayerPath('assets', 'skill-manager', 'trash'),
    registryPath: resolveLayerPath('config', 'skill-manager', 'registry.json'),
    historyPath: resolveLayerPath('config', 'skill-manager', 'history.json'),
    stagingRoot: resolveLayerPath('cache', 'skill-manager', 'staging'),
    libraryRoot: getDefaultLibraryRoot(),
  }
}

export function getDefaultProjectInstallPaths(projectPath: string): ProjectInstallPaths {
  const root = resolve(projectPath)
  return {
    projectPath: root,
    skillsDir: join(root, '.agents', 'skills'),
    lockPath: getProjectLockPath(root),
    trashRoot: resolveLayerPath('assets', 'skill-manager', 'trash'),
    registryPath: resolveLayerPath('config', 'skill-manager', 'registry.json'),
    historyPath: resolveLayerPath('config', 'skill-manager', 'history.json'),
    stagingRoot: resolveLayerPath('cache', 'skill-manager', 'staging'),
    backupRoot: resolveLayerPath('config', 'skill-manager', 'lock-backups'),
    libraryRoot: getDefaultLibraryRoot(),
  }
}

export function getDefaultProjectRegistryPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'projects.json')
}

/** 生产入口：默认路径依赖 Electron 数据目录，测试请直接调用 installer-core。 */
export function installSkills(
  request: InstallSkillsRequest,
  paths: InstallPaths = getDefaultInstallPaths(),
  hooks: ProgressHooks = {},
): Promise<InstallResult> {
  if (request.projectPath) {
    return installSkillsToProject(request, getDefaultProjectInstallPaths(request.projectPath), hooks)
  }
  return installSkillsCore(request, paths, hooks)
}

export function cleanupStaleInstallArtifacts(paths: InstallPaths = getDefaultInstallPaths()): Promise<void> {
  return cleanupCore(paths)
}

export function getDefaultDisabledRoot(): string {
  return resolveLayerPath('assets', 'skill-manager', 'disabled')
}

export function getDefaultTrashRoot(): string {
  return resolveLayerPath('assets', 'skill-manager', 'trash')
}

/**
 * 技能底座（assets 层）：`<assets>/skill-manager/library/<技能名>`。
 *
 * 安装到全局或任意项目，内容都**从这里复制**过去；底座是数据目录里保存的技能本体，
 * 目标目录只是部署副本。技能根被清掉、换机器、上游删库，都还能从这里重装。
 */
export function getDefaultLibraryRoot(): string {
  return resolveLayerPath('assets', 'skill-manager', 'library')
}

export function getDefaultFavoritesPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'favorites.json')
}

export function getDefaultFolderRegistryPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'folders.json')
}

export function getDefaultPresetsPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'presets.json')
}

export function getDefaultRegistryPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'registry.json')
}

export function getDefaultHistoryPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'history.json')
}

export function getDefaultSkillManagerSettingsPath(): string {
  return resolveLayerPath('config', 'skill-manager', 'settings.json')
}

export function getDefaultLockBackupRoot(): string {
  return resolveLayerPath('config', 'skill-manager', 'lock-backups')
}

/**
 * git 仓库缓存目录（cache 层）。
 * 「解析 → 检查更新 → 安装」整条流程只克隆一次，就是靠它；
 * 允许被「清缓存」带走，另按未访问天数与总量上限修剪。
 */
export function getDefaultRepoCacheRoot(): string {
  return resolveLayerPath('cache', 'skill-manager', 'repos')
}

/**
 * 更新计划的落盘目录（cache 层）：计划可随时重算，允许被「清缓存」带走。
 * 落盘的理由是「检查完更新、重启后仍能应用」，不是长期保存。
 */
export function getDefaultPlansRoot(): string {
  return resolveLayerPath('cache', 'skill-manager', 'plans')
}

/**
 * 写操作串行化用的锁文件。放 config 层与其它文档同目录：
 * 它是瞬时状态，但短暂存在期间不该被备份流程抓到半个文件。
 */
export function getDefaultWriteLockPath(): string {
  return resolveLayerPath('config', 'skill-manager', '.write.lock')
}
