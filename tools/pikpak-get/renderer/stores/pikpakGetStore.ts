import type {
  PikpakGetAccount,
  PikpakGetConnectionInput,
  PikpakGetConnectionView,
  PikpakGetEngineInfo,
  PikpakGetExport,
  PikpakGetLink,
  PikpakGetNodeSortKey,
  PikpakGetParseResult,
  PikpakGetTask,
  PikpakGetTaskInput,
  PikpakGetWhoami,
} from '../../shared/pikpak-get'
import { defineStore } from 'pinia'
import { flattenPikpakNodes } from '../../shared/pikpak-get'
import { invokePikpakGetIpc, pikpakGetIpcChannels } from '../ipc'
import { toIpcPayload } from '../ipc-payload'
import { pollDelayMs } from '../poll-policy'

export const usePikpakGetStore = defineStore('pikpakGet/state', () => {
  const connection = ref<PikpakGetConnectionView | null>(null)
  const engineInfo = ref<PikpakGetEngineInfo | null>(null)
  const accounts = ref<PikpakGetAccount[]>([])
  const whoami = ref<Record<string, PikpakGetWhoami>>({})
  const links = ref<PikpakGetLink[]>([])
  const tasks = ref<PikpakGetTask[]>([])
  /** 每个分享链接一份解析结果（卡片式：点开哪张解析哪张，解析缓存复用避免整树重扫） */
  const parseByLink = ref<Record<string, PikpakGetParseResult>>({})
  /** 每个分享链接独立的勾选文件 id */
  const selectedByLink = ref<Record<string, string[]>>({})
  /** 当前展开文件明细的分享卡片 id */
  const expandedLinks = ref<string[]>([])
  const parsingLinkId = ref<string | null>(null)
  const sortKey = ref<PikpakGetNodeSortKey>('default')
  /** 大小默认「大到小」，名 / 后缀默认升序 */
  const sortDesc = ref(false)
  const loading = ref(false)
  const error = ref('')
  /** 最近一次成功拉取任务的时间（ms）；null = 还没成功过 */
  const lastRefreshedAt = ref<number | null>(null)
  /** 最近一次拉取失败的说明；非空表示队列数字已过期 */
  const refreshError = ref('')
  /** 轮询是否启用（有连接时才开） */
  const polling = ref(false)
  /** 任务列表现在常驻页面（卡片内联显示），无需独立面板开关；保留字段兼容 poll-policy */
  const panelOpen = ref(false)
  let pollTimer: ReturnType<typeof setTimeout> | null = null

  const activeTasks = computed(() => tasks.value.filter(task =>
    task.status === 'queued' || task.status === 'running' || task.status === 'paused' || task.status === 'cancelling',
  ))

  const queuedTasks = computed(() => tasks.value.filter(task => task.status === 'queued'))
  /** 排队中还剩多少：任务数 / 计划文件数 / 计划体积（引擎入队时算好回传） */
  const queueSummary = computed(() => ({
    tasks: queuedTasks.value.length,
    files: queuedTasks.value.reduce((sum, task) => sum + (task.plannedFiles ?? 0), 0),
    bytes: queuedTasks.value.reduce((sum, task) => sum + (task.plannedBytes ?? 0), 0),
  }))

  /** 活跃任务里的文件：nodeId → 「正在下」/「排队中」，供解析树打标记 */
  const downloadMarks = computed(() => {
    const marks = new Map<string, 'running' | 'queued'>()
    for (const task of tasks.value) {
      if (task.status !== 'queued' && task.status !== 'running' && task.status !== 'paused' && task.status !== 'cancelling') continue
      // fileIds 是任务计划（含还没轮到的文件）；老任务 / 全选任务退回按 files 记录取键
      const ids = task.fileIds?.length ? task.fileIds : Object.keys(task.files)
      for (const id of ids) {
        if (marks.get(id) === 'running') continue
        const running = task.status === 'running' && task.currentFile === id
        marks.set(id, running ? 'running' : 'queued')
      }
    }
    return marks
  })

  // ---- 每个分享链接的解析 / 勾选状态 ----
  function parseFor(linkId: string): PikpakGetParseResult | null {
    return parseByLink.value[linkId] ?? null
  }

  function fileNodesFor(linkId: string): PikpakGetParseResult['nodes'] {
    return (parseByLink.value[linkId]?.nodes ?? []).filter(node => !node.isFolder)
  }

  function selectedFor(linkId: string): string[] {
    return selectedByLink.value[linkId] ?? []
  }

  function selectedCountFor(linkId: string): number {
    return selectedFor(linkId).length
  }

  function selectedBytesFor(linkId: string): number {
    const ids = new Set(selectedFor(linkId))
    return fileNodesFor(linkId).filter(node => ids.has(node.id)).reduce((sum, node) => sum + node.size, 0)
  }

  function orderedFileIdsFor(linkId: string): string[] {
    return flattenPikpakNodes(parseByLink.value[linkId]?.nodes ?? [], sortKey.value, sortDesc.value)
      .filter(node => !node.isFolder)
      .map(node => node.id)
  }

  function selectedDownloadOrderFor(linkId: string): string[] {
    const wanted = new Set(selectedFor(linkId))
    return orderedFileIdsFor(linkId).filter(id => wanted.has(id))
  }

  function setSortKey(key: PikpakGetNodeSortKey): void {
    sortKey.value = key
    sortDesc.value = key === 'size'
  }

  function toggleSortDesc(): void {
    sortDesc.value = !sortDesc.value
  }

  function channels(): Record<string, string> {
    return pikpakGetIpcChannels()
  }

  function invoke<T>(channel: string, ...args: unknown[]): Promise<T> {
    // 统一在边界拍平：调用方可能直接传响应式数组（如 selectedFileIds），
    // Proxy 过不了结构化克隆，会在 IPC 层抛「An object could not be cloned.」
    return invokePikpakGetIpc<T>(channel, ...args.map(toIpcPayload))
  }

  function fail(cause: unknown): never {
    error.value = cause instanceof Error ? cause.message : String(cause)
    throw cause
  }

  async function init(): Promise<void> {
    loading.value = true
    error.value = ''
    try {
      connection.value = await invoke<PikpakGetConnectionView | null>(channels().CONNECTION_GET)
      if (connection.value) {
        await Promise.all([refreshAccounts(), refreshLinks(), refreshTasks()])
        // 后台补解析所有链接（命中解析缓存，很快）：卡片未展开也能显示整体进度
        for (const link of links.value) {
          if (!parseByLink.value[link.id]) void parseLink(link.id).catch(() => undefined)
        }
        void testConnection()
        startPolling()
      }
    } catch (cause) {
      fail(cause)
    } finally {
      loading.value = false
    }
  }

  function dispose(): void {
    stopPolling()
  }

  async function saveConnection(input: PikpakGetConnectionInput): Promise<void> {
    connection.value = await invoke<PikpakGetConnectionView>(channels().CONNECTION_SET, input)
    if (connection.value) startPolling()
  }

  async function testConnection(): Promise<PikpakGetEngineInfo | null> {
    try {
      engineInfo.value = await invoke<PikpakGetEngineInfo>(channels().CONNECTION_TEST)
      return engineInfo.value
    } catch (cause) {
      engineInfo.value = null
      throw cause
    }
  }

  // ---- 账号池 ----
  async function refreshAccounts(): Promise<void> {
    accounts.value = await invoke<PikpakGetAccount[]>(channels().ACCOUNTS_LIST)
  }

  async function login(label: string, password: string): Promise<void> {
    await invoke(channels().ACCOUNTS_LOGIN, label, password)
    await refreshAccounts()
  }

  async function logout(accountId: string): Promise<void> {
    await invoke(channels().ACCOUNTS_LOGOUT, accountId)
    await refreshAccounts()
  }

  async function refreshAccount(accountId: string): Promise<void> {
    await invoke(channels().ACCOUNTS_REFRESH, accountId)
    await refreshAccounts()
  }

  async function revealPassword(accountId: string): Promise<string> {
    const result = await invoke<{ password: string }>(channels().ACCOUNTS_REVEAL_PASSWORD, accountId)
    return result.password
  }

  async function fetchWhoami(accountId: string): Promise<PikpakGetWhoami> {
    const result = await invoke<PikpakGetWhoami>(channels().ACCOUNTS_WHOAMI, accountId)
    whoami.value[accountId] = result
    return result
  }

  // ---- 分享链接 ----
  async function refreshLinks(): Promise<void> {
    links.value = await invoke<PikpakGetLink[]>(channels().LINKS_LIST)
  }

  async function addLink(url: string, folder?: string, passCode?: string): Promise<string | null> {
    const added = await invoke<PikpakGetLink>(channels().LINKS_ADD, url, folder, passCode)
    await refreshLinks()
    if (added?.id) void parseLink(added.id).catch(() => undefined)
    return added?.id ?? null
  }

  async function updateLink(linkId: string, patch: { title?: string, folder?: string, passCode?: string, url?: string }): Promise<void> {
    await invoke(channels().LINKS_UPDATE, linkId, patch)
    if (patch.url) {
      delete parseByLink.value[linkId]
      delete selectedByLink.value[linkId]
    }
    await refreshLinks()
  }

  async function deleteLink(linkId: string): Promise<void> {
    await invoke(channels().LINKS_DELETE, linkId)
    delete parseByLink.value[linkId]
    delete selectedByLink.value[linkId]
    expandedLinks.value = expandedLinks.value.filter(id => id !== linkId)
    await refreshLinks()
  }

  /** 每个链接的解析请求序号：同一链接快速重复解析只采纳最后一次，不同链接互不干扰 */
  const parseSeqByLink = new Map<string, number>()

  async function parseLink(linkId: string, force = false): Promise<PikpakGetParseResult | null> {
    const seq = (parseSeqByLink.get(linkId) ?? 0) + 1
    parseSeqByLink.set(linkId, seq)
    parsingLinkId.value = linkId
    error.value = ''
    try {
      const result = await invoke<PikpakGetParseResult>(channels().LINKS_PARSE, linkId, force)
      if (parseSeqByLink.get(linkId) !== seq) return null
      // 解析结果缺 linkId（引擎契约漂移 / 旧版 NAS 镜像）时回填请求用的 id
      parseByLink.value[linkId] = { ...result, linkId: result.linkId || linkId }
      return parseByLink.value[linkId]!
    } catch (cause) {
      if (parseSeqByLink.get(linkId) !== seq) return null
      fail(cause)
      return null
    } finally {
      if (parseSeqByLink.get(linkId) === seq) parsingLinkId.value = null
    }
  }

  /** 展开 / 收起一张分享卡片；首次展开时自动解析（会命中解析缓存，不重扫） */
  async function toggleExpand(linkId: string): Promise<void> {
    const index = expandedLinks.value.indexOf(linkId)
    if (index >= 0) {
      expandedLinks.value = expandedLinks.value.filter(id => id !== linkId)
      return
    }
    expandedLinks.value = [...expandedLinks.value, linkId]
    if (!parseByLink.value[linkId]) {
      await parseLink(linkId).catch(() => undefined)
    }
  }

  function toggleFile(linkId: string, nodeId: string): void {
    const current = selectedFor(linkId)
    const index = current.indexOf(nodeId)
    if (index >= 0) selectedByLink.value[linkId] = current.filter(item => item !== nodeId)
    else selectedByLink.value[linkId] = [...current, nodeId]
  }

  function selectAllFiles(linkId: string): void {
    selectedByLink.value[linkId] = fileNodesFor(linkId).map(node => node.id)
  }

  function clearSelection(linkId: string): void {
    selectedByLink.value[linkId] = []
  }

  /** 批量勾选/取消一组文件（文件夹勾选用） */
  function toggleFiles(linkId: string, ids: string[]): void {
    const current = new Set(selectedFor(linkId))
    const allSelected = ids.length > 0 && ids.every(id => current.has(id))
    if (allSelected) {
      selectedByLink.value[linkId] = [...current].filter(id => !ids.includes(id))
    } else {
      selectedByLink.value[linkId] = [...new Set([...current, ...ids])]
    }
  }

  /** 删除指定文件的已下载记录（重置为未下载），返回删除条数 */
  async function resetRecords(linkId: string, fileIds: string[]): Promise<number> {
    const result = await invoke<{ reset: number }>(channels().LINKS_RESET_RECORDS, linkId, fileIds)
    return result.reset
  }

  // ---- 数据导入导出 ----
  async function exportData(): Promise<PikpakGetExport> {
    return invoke<PikpakGetExport>(channels().DATA_EXPORT)
  }

  async function importData(payload: PikpakGetExport): Promise<number> {
    const result = await invoke<{ imported: number }>(channels().DATA_IMPORT, payload)
    await refreshAccounts()
    await refreshLinks()
    return result.imported
  }

  // ---- 下载任务 ----
  async function refreshTasks(): Promise<void> {
    try {
      tasks.value = await invoke<PikpakGetTask[]>(channels().TASKS_LIST)
      lastRefreshedAt.value = Date.now()
      refreshError.value = ''
    } catch (cause) {
      // 保留上一次的数据，只标记「已过期」——直接清空会让界面像任务全没了
      refreshError.value = cause instanceof Error ? cause.message : String(cause)
      throw cause
    } finally {
      scheduleNextPoll()
    }
  }

  async function startDownload(input: PikpakGetTaskInput): Promise<PikpakGetTask> {
    const task = await invoke<PikpakGetTask>(channels().TASKS_START, input)
    // 任务已提交成功；刷新失败不该让调用方以为提交失败
    await refreshTasks().catch(() => undefined)
    return task
  }

  /** 下载某张卡片里当前勾选的文件（按展示顺序）；没有可下的返回 null */
  async function downloadSelected(linkId: string): Promise<PikpakGetTask | null> {
    const ids = selectedDownloadOrderFor(linkId)
    if (!ids.length) return null
    return startDownload({ linkId, fileIds: ids })
  }

  async function cancelTask(taskId: string): Promise<void> {
    await invoke(channels().TASKS_CANCEL, taskId)
    await refreshTasks().catch(() => undefined)
  }

  async function pauseTask(taskId: string): Promise<void> {
    await invoke(channels().TASKS_PAUSE, taskId)
    await refreshTasks().catch(() => undefined)
  }

  async function resumeTask(taskId: string): Promise<void> {
    await invoke(channels().TASKS_RESUME, taskId)
    await refreshTasks().catch(() => undefined)
  }

  function scheduleNextPoll(): void {
    if (pollTimer) clearTimeout(pollTimer)
    if (!polling.value) return
    const delay = pollDelayMs({
      panelOpen: panelOpen.value,
      activeTasks: activeTasks.value.length,
      knownTasks: tasks.value.length,
    })
    pollTimer = setTimeout(() => {
      pollTimer = null
      void refreshTasks().catch(() => undefined)
    }, delay)
  }

  function startPolling(): void {
    polling.value = true
    scheduleNextPoll()
  }

  function stopPolling(): void {
    polling.value = false
    if (pollTimer) {
      clearTimeout(pollTimer)
      pollTimer = null
    }
  }

  return {
    connection,
    engineInfo,
    accounts,
    whoami,
    links,
    tasks,
    parseByLink,
    selectedByLink,
    expandedLinks,
    parsingLinkId,
    sortKey,
    sortDesc,
    loading,
    error,
    activeTasks,
    queueSummary,
    lastRefreshedAt,
    refreshError,
    downloadMarks,
    parseFor,
    fileNodesFor,
    selectedFor,
    selectedCountFor,
    selectedBytesFor,
    orderedFileIdsFor,
    selectedDownloadOrderFor,
    setSortKey,
    toggleSortDesc,
    init,
    dispose,
    saveConnection,
    testConnection,
    refreshAccounts,
    login,
    logout,
    refreshAccount,
    revealPassword,
    fetchWhoami,
    refreshLinks,
    addLink,
    updateLink,
    deleteLink,
    parseLink,
    toggleExpand,
    toggleFile,
    selectAllFiles,
    clearSelection,
    toggleFiles,
    resetRecords,
    exportData,
    importData,
    refreshTasks,
    startDownload,
    downloadSelected,
    cancelTask,
    pauseTask,
    resumeTask,
  }
})
