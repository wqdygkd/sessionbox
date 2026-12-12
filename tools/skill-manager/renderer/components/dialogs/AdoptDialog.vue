<script setup lang="ts">
// 接管未托管技能。
// 两种模式：绑定来源（之后可更新 / 禁用 / 进预设）与仅本地（只登记，不写锁）。
// 旧实现的缺口：没有「将要写入锁的条目」预览、也没有锁无效时禁用绑定来源——这里给上提示文案。
import type { InstalledSkill } from '../../../shared/skill-manager'
import { computed, ref, watch } from 'vue'
import { toast } from 'vue-sonner'
import { adoptSkillManagerSkill } from '../../ipc'
import { useSkillManagerStore } from '../../stores/skillManager'

const props = defineProps<{
  skill: InstalledSkill | null
}>()

const emit = defineEmits<{
  close: []
}>()

const store = useSkillManagerStore()

const mode = ref<'source' | 'local'>('source')
const input = ref('')
const gitRef = ref('')
const skillPath = ref('')
const busy = ref(false)
const error = ref('')

const open = computed(() => props.skill !== null)
const isProjectScope = computed(() => props.skill?.scopeId.startsWith('project:') ?? false)

watch(() => props.skill, (skill) => {
  if (!skill) return
  error.value = ''
  busy.value = false
  // 已知来源（例如链接到外部技能包）直接预填成「绑定来源」，但仍要用户确认
  const known = Boolean(skill.origin?.source && skill.origin.sourceType !== 'unknown')
  mode.value = known ? 'source' : 'local'
  input.value = known ? skill.origin.source : ''
  gitRef.value = skill.origin?.ref ?? ''
  skillPath.value = skill.origin?.skillPath ?? `${skill.dirName}/SKILL.md`
})

async function submit(): Promise<void> {
  const skill = props.skill
  if (!skill) return
  if (mode.value === 'source' && !input.value.trim()) {
    error.value = '绑定来源接管需要填写来源'
    return
  }
  busy.value = true
  error.value = ''
  try {
    const result = await adoptSkillManagerSkill({
      scopeId: skill.scopeId,
      name: skill.name,
      mode: mode.value,
      input: mode.value === 'source' ? input.value.trim() : undefined,
      ref: mode.value === 'source' ? (gitRef.value.trim() || undefined) : undefined,
      skillPath: mode.value === 'source' ? (skillPath.value.trim() || undefined) : undefined,
    })
    toast.success(result.lockManaged ? '已接管并写入锁文件' : '已本地接管（不写锁、不参与远端更新）')
    if (result.warnings.length > 0) toast.warning(result.warnings.join('；'))
    emit('close')
    await store.refresh({ silent: true })
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    busy.value = false
  }
}
</script>

<template>
  <UiDialog
    :model-value="open"
    :title="`接管 ${props.skill?.name ?? ''}`"
    width="560px"
    @update:model-value="emit('close')"
  >
    <div class="adopt-body">
      <p class="adopt-note">
        这个技能在扫描目录里，但没有来源记录。接管前它不会参与更新，也不能禁用。
      </p>

      <div class="mode-row" role="group" aria-label="接管方式">
        <button
          type="button"
          class="mode-btn"
          :class="{ 'is-active': mode === 'source' }"
          :aria-pressed="mode === 'source'"
          @click="mode = 'source'"
        >
          绑定来源（推荐）
        </button>
        <button
          type="button"
          class="mode-btn"
          :class="{ 'is-active': mode === 'local' }"
          :aria-pressed="mode === 'local'"
          @click="mode = 'local'"
        >
          仅本地接管
        </button>
      </div>

      <template v-if="mode === 'source'">
        <div class="field">
          <span class="field-label">来源</span>
          <UiInput v-model="input" placeholder="owner/repo 或仓库地址" :disabled="busy" />
        </div>
        <div class="field-row">
          <div class="field">
            <span class="field-label">ref</span>
            <UiInput v-model="gitRef" placeholder="可选" :disabled="busy" />
          </div>
          <div class="field is-wide">
            <span class="field-label">技能路径</span>
            <UiInput v-model="skillPath" placeholder="skills/foo/SKILL.md" :disabled="busy" />
          </div>
        </div>
        <p class="adopt-hint">
          {{ isProjectScope ? '接管成功会写 skills-lock.json，该项目其它机器也能装回。' : '接管成功会写全局锁（v3）。' }}
        </p>
      </template>

      <p v-else class="adopt-hint">
        只登记目录与当前内容哈希，不写锁、不参与远端更新；之后仍可再来绑定来源。
      </p>

      <p v-if="error" class="dialog-error">
        {{ error }}
      </p>
    </div>

    <template #footer>
      <UiButton size="small" @click="emit('close')">
        取消
      </UiButton>
      <UiButton size="small" type="primary" :loading="busy" @click="submit">
        接管
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.adopt-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.adopt-note {
  margin: 0;
  font-size: 12px;
  line-height: 1.6;
  color: var(--color-text-secondary);
}

.mode-row {
  display: flex;
  gap: 6px;
}

.mode-btn {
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

.field {
  display: flex;
  flex-direction: column;
  gap: 5px;
  flex: 1;
  min-width: 0;
}

.field-row {
  display: flex;
  gap: 10px;
}

.field-label {
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.adopt-hint {
  margin: 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--color-text-tertiary);
}

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
