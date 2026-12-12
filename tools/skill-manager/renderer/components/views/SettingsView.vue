<script setup lang="ts">
// 设置：策略 / 清理与回收站 / 网络与认证。
//
// 旧实现的两处硬伤：
// 1. 每个控件 `@change` 直接提交，失败只 toast，控件仍显示未保存的值 → 现在改成**草稿 + 保存**，
//    失败时草稿保留、明确报错，不会出现「界面显示 A、磁盘是 B」；
// 2. `trashRetentionDays` / `trashMaxBytes` / `disabledLockPolicy` 三个字段**渲染层从不读写**
//    （回收站里只读展示），现在都可改。
import type { SkillManagerSettings, TokenState } from '../../../shared/skill-manager'
import { onMounted, reactive, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import {
  deleteSkillManagerToken,
  getSkillManagerSettings,
  listSkillManagerTokens,
  saveSkillManagerToken,
  updateSkillManagerSettings,
} from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const store = useSkillManagerStore()

const saved = ref<SkillManagerSettings | null>(null)
const draft = reactive<SkillManagerSettings>({
  autoReDisable: false,
  trashRetentionDays: 30,
  trashMaxBytes: 200 * 1024 * 1024,
  disabledLockPolicy: 'delete',
  defaultUpdatePolicy: 'safe',
  autoCheckIntervalHours: 24,
  removePolicy: 'trash',
  networkTimeoutMs: 15_000,
})

const tokens = ref<TokenState | null>(null)
const tokenHost = ref('')
const tokenValue = ref('')
const saving = ref(false)
const savingToken = ref(false)
const error = ref('')

const MB = 1024 * 1024

function syncDraft(source: SkillManagerSettings): void {
  Object.assign(draft, source)
}

onMounted(async () => {
  await Promise.all([loadSettings(), loadTokens()])
})

async function loadSettings(): Promise<void> {
  try {
    const result = await getSkillManagerSettings()
    saved.value = result
    store.settings = result
    syncDraft(result)
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
}

async function loadTokens(): Promise<void> {
  try {
    tokens.value = await listSkillManagerTokens()
  }
  catch {
    // 令牌读取失败不影响其它设置
  }
}

const dirty = ref(false)

function dirtyCompare(a: SkillManagerSettings, b: SkillManagerSettings): boolean {
  return a.autoReDisable !== b.autoReDisable
    || a.trashRetentionDays !== b.trashRetentionDays
    || a.trashMaxBytes !== b.trashMaxBytes
    || a.disabledLockPolicy !== b.disabledLockPolicy
    || a.defaultUpdatePolicy !== b.defaultUpdatePolicy
    || a.autoCheckIntervalHours !== b.autoCheckIntervalHours
    || a.removePolicy !== b.removePolicy
    || a.networkTimeoutMs !== b.networkTimeoutMs
}

watch(draft, () => {
  dirty.value = saved.value ? dirtyCompare(draft, saved.value) : false
})

watch(() => saved.value, (value) => {
  if (value && !dirty.value) syncDraft(value)
})

async function save(): Promise<void> {
  saving.value = true
  error.value = ''
  try {
    const result = await updateSkillManagerSettings({ ...draft })
    saved.value = result
    store.settings = result
    syncDraft(result)
    dirty.value = false
    toast.success('设置已保存')
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    saving.value = false
  }
}

async function saveToken(): Promise<void> {
  if (!tokenHost.value.trim() || !tokenValue.value.trim()) return
  savingToken.value = true
  try {
    tokens.value = await saveSkillManagerToken(tokenHost.value.trim(), tokenValue.value.trim())
    tokenHost.value = ''
    tokenValue.value = ''
    toast.success('令牌已加密保存')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
  finally {
    savingToken.value = false
  }
}

async function removeToken(host: string): Promise<void> {
  try {
    tokens.value = await deleteSkillManagerToken(host)
    toast.success('已删除令牌')
  }
  catch (reason) {
    toast.error(reason instanceof Error ? reason.message : String(reason))
  }
}
</script>

<template>
  <div class="settings-view">
    <div class="view-toolbar">
      <span class="toolbar-title">设置</span>
      <span v-if="dirty" class="dirty-hint">有未保存的修改</span>
      <span class="toolbar-spacer" />
      <UiButton type="primary" size="small" :loading="saving" :disabled="!dirty" @click="save">
        保存设置
      </UiButton>
    </div>

    <div class="view-body">
      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>

      <section class="settings-section">
        <h3 class="section-title">
          更新策略
        </h3>
        <div class="setting-row">
          <span class="setting-label">默认更新策略</span>
          <div class="seg-row">
            <button type="button" class="seg-btn" :class="{ 'is-active': draft.defaultUpdatePolicy === 'safe' }" @click="draft.defaultUpdatePolicy = 'safe'">
              安全（只更新已选中）
            </button>
            <button type="button" class="seg-btn" :class="{ 'is-active': draft.defaultUpdatePolicy === 'sync' }" @click="draft.defaultUpdatePolicy = 'sync'">
              同步（连新增一起勾）
            </button>
          </div>
        </div>
        <div class="setting-row">
          <span class="setting-label">自动检查间隔（小时，0 = 关闭）</span>
          <input v-model.number="draft.autoCheckIntervalHours" class="native-input" type="number" min="0" max="168">
        </div>
        <div class="setting-row">
          <span class="setting-label">网络超时（毫秒）</span>
          <input v-model.number="draft.networkTimeoutMs" class="native-input" type="number" min="3000" max="120000" step="1000">
        </div>
      </section>

      <section class="settings-section">
        <h3 class="section-title">
          清理与回收站
        </h3>
        <div class="setting-row">
          <span class="setting-label">卸载 / 移除时</span>
          <div class="seg-row">
            <button type="button" class="seg-btn" :class="{ 'is-active': draft.removePolicy === 'trash' }" @click="draft.removePolicy = 'trash'">
              移入回收站
            </button>
            <button type="button" class="seg-btn" :class="{ 'is-active': draft.removePolicy === 'keep' }" @click="draft.removePolicy = 'keep'">
              保留目录
            </button>
          </div>
        </div>
        <div class="setting-row">
          <span class="setting-label">回收站保留天数</span>
          <input v-model.number="draft.trashRetentionDays" class="native-input" type="number" min="0" max="365">
        </div>
        <div class="setting-row">
          <span class="setting-label">回收站体积上限（MB）</span>
          <input
            :value="Math.round(draft.trashMaxBytes / MB)"
            class="native-input"
            type="number"
            min="0"
            @input="draft.trashMaxBytes = Math.max(0, Number(($event.target as HTMLInputElement).value) || 0) * MB"
          >
        </div>
        <label class="setting-row">
          <span class="setting-label">禁用项被外部工具恢复时自动重新禁用</span>
          <UiCheckbox v-model="draft.autoReDisable" />
        </label>
        <div class="setting-row">
          <span class="setting-label">禁用时如何处理锁（全局 / 项目）</span>
          <div class="seg-row">
            <button type="button" class="seg-btn" :class="{ 'is-active': draft.disabledLockPolicy === 'delete' }" @click="draft.disabledLockPolicy = 'delete'">
              全局删条目
            </button>
            <button type="button" class="seg-btn" :class="{ 'is-active': draft.disabledLockPolicy === 'keep' }" @click="draft.disabledLockPolicy = 'keep'">
              一律保留
            </button>
          </div>
        </div>
      </section>

      <section class="settings-section">
        <h3 class="section-title">
          网络与认证
        </h3>
        <p class="section-note">
          私有仓库需要令牌：GitHub 用 PAT，TFS / Azure 用 PAT。令牌只经请求头或 GIT_ASKPASS 注入，
          不拼进 URL、不写日志；已存令牌以 safeStorage 信封加密，取不回明文。
        </p>
        <div class="setting-row">
          <UiInput v-model="tokenHost" class="token-host" placeholder="host，例如 github.com 或 tfs.example.internal:8080" />
          <UiInput v-model="tokenValue" class="token-value" type="password" placeholder="token" />
          <UiButton size="small" :loading="savingToken" :disabled="!tokenHost.trim() || !tokenValue.trim()" @click="saveToken">
            保存令牌
          </UiButton>
        </div>

        <div v-if="tokens && tokens.hosts.length > 0" class="token-list">
          <div v-for="item in tokens.hosts" :key="item.host" class="token-row">
            <span class="token-name">{{ item.host }}</span>
            <span class="token-meta">{{ item.sealed ? '已加密' : '明文' }} · {{ new Date(item.updatedAt).toLocaleDateString('zh-CN') }}</span>
            <span class="toolbar-spacer" />
            <UiButton size="small" text @click="removeToken(item.host)">
              删除
            </UiButton>
          </div>
        </div>
        <p v-else class="section-note">
          还没有保存任何令牌。也可以用环境变量 GITHUB_TOKEN / GH_TOKEN。
        </p>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings-view {
  display: flex;
  flex-direction: column;
  flex: 1;
  min-height: 0;
}

.view-toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 48px;
  padding: 0 16px;
  flex: none;
}

.toolbar-title {
  font-size: 12px;
  font-weight: 500;
}

.dirty-hint {
  font-size: 11px;
  color: var(--color-warning);
}

.toolbar-spacer {
  flex: 1;
}

.view-body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 12px 16px 20px;
  border-top: 1px solid var(--color-border-light);
}

.settings-section {
  padding: 12px 0;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.section-title {
  margin: 0 0 8px;
  font-size: 11px;
  font-weight: 500;
  color: var(--color-text-secondary);
}

.section-note {
  margin: 0 0 8px;
  font-size: 11px;
  line-height: 1.7;
  color: var(--color-text-tertiary);
}

.setting-row {
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 32px;
}

.setting-label {
  flex: 1;
  min-width: 0;
  font-size: 12px;
  color: var(--color-text-secondary);
}

.seg-row {
  display: flex;
  gap: 4px;
}

.seg-btn {
  height: 26px;
  padding: 0 10px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text-secondary);
  font-size: 12px;
  cursor: pointer;

  &.is-active {
    border-color: color-mix(in srgb, var(--color-primary) 40%, transparent);
    background: color-mix(in srgb, var(--color-primary) 9%, transparent);
    color: var(--color-text-primary);
  }
}

.native-input {
  width: 96px;
  height: 26px;
  padding: 0 8px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  background: var(--color-well);
  color: var(--color-text-primary);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}

.token-host {
  width: 300px;
}

.token-value {
  width: 220px;
}

.token-list {
  display: flex;
  flex-direction: column;
  margin-top: 8px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
}

.token-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 6px 10px;

  & + & {
    border-top: 1px solid var(--color-border-light);
  }
}

.token-name {
  font-family: var(--font-mono);
  font-size: 11px;
}

.token-meta {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.dialog-error {
  margin: 0 0 8px;
  font-size: 12px;
  color: var(--color-error);
}
</style>
