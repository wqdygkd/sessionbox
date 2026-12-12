// 技能管理的唯一数据源。
//
// 拆分前：SkillManagerPage.vue 里 79 个 ref / 26 个 computed 全部堆在一个组件里，
// 其中 inventory / favorites / settings 各有 2–3 个写入点（三个 loader 互相覆盖），
// 弹窗与视图共享同一批 ref，导致「在回收站里改设置会把设置弹窗的值冲掉」这类竞态。
//
// 现在的边界：
// - store 只持有**跨视图共享**的状态：库存、收藏、设置、进度、筛选与选中；
// - 弹窗自己的表单状态（安装勾选、预设草稿、令牌输入）留在组件里，不进 store；
// - 一次性列表（预设、项目、令牌、回收站）由各自视图拉取，避免 store 变成第二个后端。
import type {
  FavoritesView,
  FavoriteViewItem,
  InstalledSkill,
  Inventory,
  ProgressEvent,
  ScopeInventory,
  SkillManagerSettings,
  SkillState,
} from '../../shared/skill-manager'
import type { StateFilter } from '../../shared/view-model'
import { defineStore } from 'pinia'
import { computed, ref } from 'vue'
import { toast } from 'vue-sonner'
import { skillOriginKey } from '../../shared/skill-manager'
import { countByFilter, filterGroups, summaryIssueCount } from '../../shared/view-model'
import {
  checkSkillManagerUpdates,
  deleteSkillManagerSkill,
  getSkillManagerFavorites,
  getSkillManagerSettings,
  onSkillManagerProgress,
  scanSkillManager,
  setSkillManagerEnabled,
  toggleSkillManagerFavorite,
  uninstallSkillManagerSkill,
} from '../ipc'

const AUTO_CHECK_KEY = 'skill-manager:last-auto-check'
const AUTO_CHECK_CONCURRENCY = 2

export const useSkillManagerStore = defineStore('skill-manager', () => {
  // ── 库存 ────────────────────────────────────────────────────────────────
  const inventory = ref<Inventory | null>(null)
  const loading = ref(false)
  const error = ref('')
  /** 上一次扫描失败但仍有旧快照可看时为 true：表格照常显示，顶部给一条提示 */
  const stale = ref(false)

  // ── 视图状态（跨子路由共享：切换页签不丢筛选） ──────────────────────────
  const activeScopeId = ref('')
  const search = ref('')
  const stateFilter = ref<StateFilter>('all')
  const collapsed = ref<Record<string, boolean>>({})

  // ── 跨视图集合 ──────────────────────────────────────────────────────────
  const favorites = ref<FavoritesView | null>(null)
  const settings = ref<SkillManagerSettings | null>(null)

  // ── 进度 ────────────────────────────────────────────────────────────────
  const progress = ref<ProgressEvent | null>(null)
  let stopProgress: (() => void) | null = null

  const scopes = computed<ScopeInventory[]>(() => inventory.value?.scopes ?? [])

  const activeScope = computed<ScopeInventory | undefined>(() => {
    const found = scopes.value.find(item => item.scope.id === activeScopeId.value)
    return found ?? scopes.value[0]
  })

  const activeGroups = computed(() => activeScope.value?.groups ?? [])
  const activeSkills = computed<InstalledSkill[]>(() => activeScope.value?.skills ?? [])
  const activeRemoved = computed(() => activeScope.value?.removed ?? [])
  const activeSummary = computed(() => activeScope.value?.summary)

  const trackedGroups = computed(() => filterGroups(activeGroups.value.filter(g => !g.orphan), stateFilter.value, search.value))
  const orphanGroups = computed(() => filterGroups(activeGroups.value.filter(g => g.orphan), stateFilter.value, search.value))
  const visibleCount = computed(() =>
    [...trackedGroups.value, ...orphanGroups.value].reduce((sum, group) => sum + group.skills.length, 0))

  const counts = computed(() => countByFilter(activeSkills.value))
  /** 顶部一句话里的「待处理」：不含未托管与已禁用 */
  const issueCount = computed(() => (activeSummary.value ? summaryIssueCount(activeSummary.value) : 0))
  const totalSkills = computed(() => activeSummary.value?.total ?? 0)

  const favoriteMap = computed(() => {
    const map = new Map<string, FavoriteViewItem>()
    for (const item of favorites.value?.items ?? []) map.set(item.key, item)
    return map
  })

  function favoriteFor(origin: InstalledSkill['origin']): FavoriteViewItem | undefined {
    return favoriteMap.value.get(skillOriginKey(origin))
  }

  function isCollapsed(key: string): boolean {
    return collapsed.value[key] === true
  }

  function toggleGroup(key: string): void {
    collapsed.value = { ...collapsed.value, [key]: !isCollapsed(key) }
  }

  function setScope(id: string): void {
    activeScopeId.value = id
  }

  // ── 读取 ────────────────────────────────────────────────────────────────
  /**
   * 扫描本机技能。
   * 关键行为：**失败不清空已有快照**——旧实现把 inventory 置 null，一次网络/权限抖动
   * 就会让整页变成错误占位、连之前选中的 scope 都丢了。现在保留数据并标 stale。
   */
  async function refresh(options: { silent?: boolean } = {}): Promise<void> {
    if (!options.silent) loading.value = true
    error.value = ''
    try {
      const next = await scanSkillManager()
      inventory.value = next
      stale.value = false
      const ids = next.scopes.map(item => item.scope.id)
      if (!ids.includes(activeScopeId.value)) activeScopeId.value = ids[0] ?? ''
    }
    catch (reason) {
      const message = reason instanceof Error ? reason.message : String(reason)
      error.value = message
      stale.value = inventory.value !== null
      if (stale.value) toast.warning(`扫描失败，正在显示上次结果：${message}`)
    }
    finally {
      loading.value = false
    }
  }

  const loaded = computed(() => inventory.value !== null)

  async function ensureLoaded(): Promise<void> {
    if (inventory.value || loading.value) return
    await refresh()
  }

  async function loadFavorites(): Promise<void> {
    try {
      favorites.value = await getSkillManagerFavorites()
    }
    catch {
      // 收藏是附加信息，读不到不该阻断主流程；点星标时会再次尝试
    }
  }

  async function loadSettings(): Promise<void> {
    try {
      settings.value = await getSkillManagerSettings()
    }
    catch {
      // 同上：设置读不到时用默认值渲染，并在设置页给出错误
    }
  }

  // ── 写操作（store 只做「执行 + 刷新」，确认与文案在调用方） ──────────────
  async function setEnabled(scopeId: string, names: string[], enabled: boolean): Promise<{ warnings: string[] }> {
    const result = await setSkillManagerEnabled({ scopeId, names, enabled })
    await refresh({ silent: true })
    return { warnings: result.warnings }
  }

  async function removeSkill(scopeId: string, name: string): Promise<void> {
    await deleteSkillManagerSkill(scopeId, name)
    await refresh({ silent: true })
  }

  /** 卸载已托管技能（进回收站 + 删锁条目 + 墓碑），返回 historyId 供「撤销」 */
  async function uninstallSkill(scopeId: string, name: string): Promise<{ historyId: string, warnings: string[] }> {
    const result = await uninstallSkillManagerSkill(scopeId, name)
    await refresh({ silent: true })
    return { historyId: result.historyId, warnings: result.warnings }
  }

  async function setFavorite(skill: InstalledSkill, favorite: boolean): Promise<void> {
    favorites.value = await toggleSkillManagerFavorite({
      origin: skill.origin,
      name: skill.name,
      favorite,
      snapshot: {
        description: skill.description,
        category: skill.category,
        scopeId: skill.scopeId,
        state: skill.state,
      },
    })
  }

  // ── 进度订阅 ────────────────────────────────────────────────────────────
  /** 长任务进度；终态事件后清空，避免进度条挂在页面上 */
  function startProgressListener(): void {
    if (stopProgress) return
    stopProgress = onSkillManagerProgress((event) => {
      progress.value = event
      if (event.phase === 'done' || event.phase === 'error') {
        window.setTimeout(() => {
          if (progress.value?.operationId === event.operationId) progress.value = null
        }, 1200)
      }
    })
  }

  /**
   * 后台检查更新（进入页面时静默跑一次）。
   * 与旧实现的差别：时间戳**成功后才写**（旧实现先写再跑，一次失败会锁死整个间隔），
   * 失败逐组吞掉但记录到返回值里。
   */
  async function runAutoCheck(): Promise<{ checked: number, failed: number }> {
    if (!inventory.value) return { checked: 0, failed: 0 }
    const hours = settings.value?.autoCheckIntervalHours ?? 24
    if (hours <= 0) return { checked: 0, failed: 0 }
    const last = Number(window.localStorage.getItem(AUTO_CHECK_KEY) ?? 0)
    if (Number.isFinite(last) && last > 0 && Date.now() - last < hours * 3_600_000) {
      return { checked: 0, failed: 0 }
    }

    const targets = scopes.value.flatMap(scope =>
      scope.groups
        .filter(group => !group.orphan && group.counts.update + group.counts.missing + group.counts.removed > 0)
        .map(group => ({ scopeId: scope.scope.id, groupKey: group.key })),
    )
    if (targets.length === 0) {
      window.localStorage.setItem(AUTO_CHECK_KEY, String(Date.now()))
      return { checked: 0, failed: 0 }
    }

    // 逐批并发，避免一次打满网络；单组失败不影响其它组
    let checked = 0
    let failed = 0
    for (let i = 0; i < targets.length; i += AUTO_CHECK_CONCURRENCY) {
      const batch = targets.slice(i, i + AUTO_CHECK_CONCURRENCY)
      const results = await Promise.allSettled(batch.map(target => checkSkillManagerUpdates(target)))
      for (const result of results) {
        if (result.status === 'fulfilled') checked++
        else failed++
      }
    }
    // 只有真正跑完才推进时间戳：失败要让下次进入还能重试
    if (failed === 0) window.localStorage.setItem(AUTO_CHECK_KEY, String(Date.now()))
    return { checked, failed }
  }

  /** 工具页关闭时必须调用：退订进度、丢弃在飞请求的落地结果由调用方保证 */
  function dispose(): void {
    stopProgress?.()
    stopProgress = null
    progress.value = null
  }

  function stateOf(skill: InstalledSkill): SkillState {
    return skill.state
  }

  return {
    // state
    inventory,
    loading,
    error,
    stale,
    activeScopeId,
    search,
    stateFilter,
    collapsed,
    favorites,
    settings,
    progress,
    // getters
    scopes,
    activeScope,
    activeGroups,
    activeSkills,
    activeRemoved,
    activeSummary,
    trackedGroups,
    orphanGroups,
    visibleCount,
    counts,
    issueCount,
    totalSkills,
    favoriteMap,
    loaded,
    favoriteFor,
    isCollapsed,
    stateOf,
    // actions
    setScope,
    toggleGroup,
    refresh,
    ensureLoaded,
    loadFavorites,
    loadSettings,
    setEnabled,
    removeSkill,
    uninstallSkill,
    setFavorite,
    startProgressListener,
    runAutoCheck,
    dispose,
  }
})
