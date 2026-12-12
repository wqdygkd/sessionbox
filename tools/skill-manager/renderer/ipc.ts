import type {
  AdoptRequest,
  AdoptResult,
  ApplyPlanRequest,
  ApplyPlanResult,
  CheckUpdatesRequest,
  CuratedAddRequest,
  CuratedFile,
  DeleteSkillResult,
  DiscoverView as DiscoverViewData,
  FavoriteCategoryRequest,
  FavoritesView,
  FavoriteToggleRequest,
  FavoriteUpdateRequest,
  FolderRecord,
  InstallResult,
  InstallSkillsRequest,
  Inventory,
  PresetApplyRequest,
  PresetApplyResult,
  PresetSaveRequest,
  PresetsExportResult,
  PresetsFile,
  ProgressEvent,
  ProjectRecord,
  ReadSkillResult,
  RemovedSkillsResult,
  RepoCatalog,
  SelectionApplyRequest,
  SelectionPlanRequest,
  SetEnabledRequest,
  SetEnabledResult,
  SkillManagerSettings,
  SourceCatalog,
  TokenState,
  TrashClearResult,
  TrashListResult,
  TrashMutationResult,
  UndoPlanRequest,
  UndoPlanResult,
  UpdatePlan,
} from '../shared/skill-manager'
import { createIpcHelpers } from '@renderer/shared/ipc/createIpcHelpers'
import { SKILL_MANAGER_CHANNELS } from '../shared/skill-manager'

const { invoke, on } = createIpcHelpers('skillManager', '技能管理')

export function scanSkillManager(scopeId?: string): Promise<Inventory> {
  return invoke<Inventory>(SKILL_MANAGER_CHANNELS.SCAN, scopeId)
}

/**
 * 订阅长任务进度。返回退订函数——组件必须在 onUnmounted 里调用，
 * 否则关掉工具页后监听会挂在 preload 上（ToolPane 会把工具常驻挂载）。
 */
export function onSkillManagerProgress(handler: (event: ProgressEvent) => void): () => void {
  try {
    return on<ProgressEvent>(SKILL_MANAGER_CHANNELS.EVENT_PROGRESS, handler)
  }
  catch {
    // 网页预览没有 preload：退化成空订阅，不阻塞页面
    return () => {}
  }
}

export function readSkillFile(scopeId: string, name: string): Promise<ReadSkillResult> {
  return invoke<ReadSkillResult>(SKILL_MANAGER_CHANNELS.READ_SKILL, { scopeId, name })
}

export function resolveSkillSource(input: string, ref?: string): Promise<SourceCatalog> {
  return invoke<SourceCatalog>(SKILL_MANAGER_CHANNELS.RESOLVE_SOURCE, { input, ref })
}

export function getRepoCatalog(scopeId: string, groupKey: string): Promise<RepoCatalog> {
  return invoke<RepoCatalog>(SKILL_MANAGER_CHANNELS.REPO_CATALOG, { scopeId, groupKey })
}

/** 改选预览：勾选集合 = 期望成员关系（新勾的安装、取消勾的卸载），返回合并计划 */
export function previewSkillSelection(request: SelectionPlanRequest): Promise<UpdatePlan> {
  return invoke<UpdatePlan>(SKILL_MANAGER_CHANNELS.PREVIEW_SELECTION, request)
}

/** 应用改选：执行 previewSkillSelection 产出的计划 */
export function applySkillSelection(request: SelectionApplyRequest): Promise<ApplyPlanResult> {
  return invoke<ApplyPlanResult>(SKILL_MANAGER_CHANNELS.APPLY_SELECTION, request)
}
export function installSkillManagerSkills(request: InstallSkillsRequest): Promise<InstallResult> {
  return invoke<InstallResult>(SKILL_MANAGER_CHANNELS.INSTALL_SKILLS, request)
}

export function listSkillManagerProjects(): Promise<ProjectRecord[]> {
  return invoke<ProjectRecord[]>(SKILL_MANAGER_CHANNELS.PROJECTS_LIST)
}

export function addSkillManagerProject(path: string): Promise<ProjectRecord> {
  return invoke<ProjectRecord>(SKILL_MANAGER_CHANNELS.PROJECTS_ADD, { path })
}

export function removeSkillManagerProject(id: string): Promise<void> {
  return invoke<void>(SKILL_MANAGER_CHANNELS.PROJECTS_REMOVE, { id })
}

export function rescanSkillManagerProject(id: string): Promise<ProjectRecord> {
  return invoke<ProjectRecord>(SKILL_MANAGER_CHANNELS.PROJECTS_RESCAN, { id })
}

/** 系统目录选择器；用户取消返回 null（手输路径仍可兜底） */
export function pickSkillManagerProjectDir(): Promise<string | null> {
  return invoke<string | null>(SKILL_MANAGER_CHANNELS.PROJECTS_PICK)
}

export function listSkillManagerFolders(): Promise<FolderRecord[]> {
  return invoke<FolderRecord[]>(SKILL_MANAGER_CHANNELS.FOLDERS_LIST)
}

export function addSkillManagerFolder(path: string): Promise<FolderRecord> {
  return invoke<FolderRecord>(SKILL_MANAGER_CHANNELS.FOLDERS_ADD, { path })
}

export function removeSkillManagerFolder(id: string): Promise<void> {
  return invoke<void>(SKILL_MANAGER_CHANNELS.FOLDERS_REMOVE, { id })
}

export function pickSkillManagerFolderDir(): Promise<string | null> {
  return invoke<string | null>(SKILL_MANAGER_CHANNELS.FOLDERS_PICK)
}

export function checkSkillManagerUpdates(request: CheckUpdatesRequest): Promise<UpdatePlan> {
  return invoke<UpdatePlan>(SKILL_MANAGER_CHANNELS.CHECK_UPDATES, request)
}

export function applySkillManagerPlan(request: ApplyPlanRequest): Promise<ApplyPlanResult> {
  return invoke<ApplyPlanResult>(SKILL_MANAGER_CHANNELS.APPLY_PLAN, request)
}

export function undoSkillManagerPlan(request: UndoPlanRequest): Promise<UndoPlanResult> {
  return invoke<UndoPlanResult>(SKILL_MANAGER_CHANNELS.UNDO_PLAN, request)
}

export function setSkillManagerEnabled(request: SetEnabledRequest): Promise<SetEnabledResult> {
  return invoke<SetEnabledResult>(SKILL_MANAGER_CHANNELS.SET_ENABLED, request)
}

export function listSkillManagerTrash(): Promise<TrashListResult> {
  return invoke<TrashListResult>(SKILL_MANAGER_CHANNELS.TRASH_LIST)
}

export function restoreSkillManagerTrash(operationId: string, name: string): Promise<TrashMutationResult> {
  return invoke<TrashMutationResult>(SKILL_MANAGER_CHANNELS.TRASH_RESTORE, { operationId, name })
}

export function deleteSkillManagerTrash(operationId: string, name: string): Promise<TrashMutationResult> {
  return invoke<TrashMutationResult>(SKILL_MANAGER_CHANNELS.TRASH_DELETE, { operationId, name })
}

export function clearSkillManagerTrash(): Promise<TrashClearResult> {
  return invoke<TrashClearResult>(SKILL_MANAGER_CHANNELS.TRASH_CLEAR)
}

export function getSkillManagerSettings(): Promise<SkillManagerSettings> {
  return invoke<SkillManagerSettings>(SKILL_MANAGER_CHANNELS.SETTINGS_GET)
}

export function updateSkillManagerSettings(settings: Partial<SkillManagerSettings>): Promise<SkillManagerSettings> {
  return invoke<SkillManagerSettings>(SKILL_MANAGER_CHANNELS.SETTINGS_UPDATE, settings)
}

export function listSkillManagerTokens(): Promise<TokenState> {
  return invoke<TokenState>(SKILL_MANAGER_CHANNELS.TOKENS_LIST)
}

export function saveSkillManagerToken(host: string, token: string): Promise<TokenState> {
  return invoke<TokenState>(SKILL_MANAGER_CHANNELS.TOKEN_SAVE, { host, token })
}

export function deleteSkillManagerToken(host: string): Promise<TokenState> {
  return invoke<TokenState>(SKILL_MANAGER_CHANNELS.TOKEN_DELETE, { host })
}

export function getSkillManagerFavorites(): Promise<FavoritesView> {
  return invoke<FavoritesView>(SKILL_MANAGER_CHANNELS.FAVORITES_GET)
}

export function toggleSkillManagerFavorite(request: FavoriteToggleRequest): Promise<FavoritesView> {
  return invoke<FavoritesView>(SKILL_MANAGER_CHANNELS.FAVORITES_TOGGLE, request)
}

export function updateSkillManagerFavorite(request: FavoriteUpdateRequest): Promise<FavoritesView> {
  return invoke<FavoritesView>(SKILL_MANAGER_CHANNELS.FAVORITES_UPDATE, request)
}

export function saveSkillManagerFavoriteCategory(request: FavoriteCategoryRequest): Promise<FavoritesView> {
  return invoke<FavoritesView>(SKILL_MANAGER_CHANNELS.FAVORITES_CATEGORY_SAVE, request)
}

export function deleteSkillManagerFavoriteCategory(id: string): Promise<FavoritesView> {
  return invoke<FavoritesView>(SKILL_MANAGER_CHANNELS.FAVORITES_CATEGORY_DELETE, id)
}

export function getSkillManagerPresets(): Promise<PresetsFile> {
  return invoke<PresetsFile>(SKILL_MANAGER_CHANNELS.PRESETS_GET)
}

export function saveSkillManagerPreset(request: PresetSaveRequest): Promise<PresetsFile> {
  return invoke<PresetsFile>(SKILL_MANAGER_CHANNELS.PRESET_SAVE, request)
}

export function deleteSkillManagerPreset(id: string): Promise<PresetsFile> {
  return invoke<PresetsFile>(SKILL_MANAGER_CHANNELS.PRESET_DELETE, id)
}

export function applySkillManagerPreset(request: PresetApplyRequest): Promise<PresetApplyResult> {
  return invoke<PresetApplyResult>(SKILL_MANAGER_CHANNELS.PRESET_APPLY, request)
}

export function importSkillManagerPresets(raw: string): Promise<PresetsFile> {
  return invoke<PresetsFile>(SKILL_MANAGER_CHANNELS.PRESETS_IMPORT, raw)
}

export function exportSkillManagerPresets(): Promise<PresetsExportResult> {
  return invoke<PresetsExportResult>(SKILL_MANAGER_CHANNELS.PRESETS_EXPORT)
}

export function listSkillManagerRemoved(): Promise<RemovedSkillsResult> {
  return invoke<RemovedSkillsResult>(SKILL_MANAGER_CHANNELS.REMOVED_LIST)
}

export function reinstallSkillManagerRemoved(scopeId: string, name: string): Promise<InstallResult> {
  return invoke<InstallResult>(SKILL_MANAGER_CHANNELS.REMOVED_REINSTALL, { scopeId, name })
}

export function forgetSkillManagerRemoved(scopeId: string, name: string): Promise<void> {
  return invoke<void>(SKILL_MANAGER_CHANNELS.REMOVED_FORGET, { scopeId, name })
}

export function adoptSkillManagerSkill(request: AdoptRequest): Promise<AdoptResult> {
  return invoke<AdoptResult>(SKILL_MANAGER_CHANNELS.ADOPT_SKILL, request)
}

export function deleteSkillManagerSkill(scopeId: string, name: string): Promise<DeleteSkillResult> {
  return invoke<DeleteSkillResult>(SKILL_MANAGER_CHANNELS.DELETE_SKILL, { scopeId, name })
}

/** 卸载已托管技能：进回收站、删锁条目、写墓碑，可撤销 */
export function uninstallSkillManagerSkill(scopeId: string, name: string): Promise<ApplyPlanResult> {
  return invoke<ApplyPlanResult>(SKILL_MANAGER_CHANNELS.UNINSTALL_SKILL, { scopeId, name })
}

/** 发现：9 个榜单（综合/安装量/趋势/热度/活跃/官方/新星/仓库/发布者），数据取自 linkly.ai */
export function listSkillManagerDiscover(): Promise<DiscoverViewData> {
  return invoke<DiscoverViewData>(SKILL_MANAGER_CHANNELS.DISCOVER_LIST)
}

export function refreshSkillManagerDiscover(): Promise<DiscoverViewData> {
  return invoke<DiscoverViewData>(SKILL_MANAGER_CHANNELS.DISCOVER_REFRESH)
}

/** 精选：本地维护的推荐清单（独立于收藏） */
export function listSkillManagerCurated(): Promise<CuratedFile> {
  return invoke<CuratedFile>(SKILL_MANAGER_CHANNELS.CURATED_LIST)
}

export function addSkillManagerCurated(request: CuratedAddRequest): Promise<CuratedFile> {
  return invoke<CuratedFile>(SKILL_MANAGER_CHANNELS.CURATED_ADD, request)
}

export function removeSkillManagerCurated(key: string): Promise<CuratedFile> {
  return invoke<CuratedFile>(SKILL_MANAGER_CHANNELS.CURATED_REMOVE, { key })
}
