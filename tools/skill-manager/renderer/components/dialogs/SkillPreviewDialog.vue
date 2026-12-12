<script setup lang="ts">
// SKILL.md 预览。
//
// 旧实现里 `read-skill` 通道一直存在但**没人调用**：既不能确认技能内容，也就失去了
// 「安装前看清它是什么」这条安全提示（技能内容是给 AI 的指令，属于供应链面）。
// 这里补上最小可用的预览：正文 + 文件树。
import type { InstalledSkill, ReadSkillResult } from '../../../shared/skill-manager'
import { computed, ref, watch } from 'vue'
import { readSkillFile } from '../../ipc'

const props = defineProps<{
  skill: InstalledSkill | null
}>()

const emit = defineEmits<{
  close: []
}>()

const loading = ref(false)
const error = ref('')
const data = ref<ReadSkillResult | null>(null)

const open = computed(() => props.skill !== null)

watch(() => props.skill, async (skill) => {
  if (!skill) return
  loading.value = true
  error.value = ''
  data.value = null
  try {
    data.value = await readSkillFile(skill.scopeId, skill.name)
  }
  catch (reason) {
    error.value = reason instanceof Error ? reason.message : String(reason)
  }
  finally {
    loading.value = false
  }
})
</script>

<template>
  <UiDialog
    :model-value="open"
    :title="`${props.skill?.name ?? ''} · SKILL.md`"
    width="760px"
    @update:model-value="emit('close')"
  >
    <div class="preview-body">
      <p v-if="loading" class="cell-muted">
        正在读取…
      </p>
      <p v-else-if="error" class="dialog-error">
        {{ error }}
      </p>
      <template v-else-if="data">
        <div class="preview-meta">
          <span class="cell-muted">{{ data.markdown.length }} 字符</span>
          <span class="cell-muted">·</span>
          <span class="cell-muted">{{ data.files.length }} 个顶层条目</span>
          <UiChip v-if="data.truncated" tone="warning" variant="outline">
            内容过长已截断
          </UiChip>
        </div>

        <div class="preview-columns">
          <pre class="markdown">{{ data.markdown }}</pre>
          <aside class="file-tree">
            <div v-for="node in data.files" :key="node.path" class="file-row">
              <span class="file-kind">{{ node.type === 'dir' ? '▸' : node.type === 'link' ? '↗' : '·' }}</span>
              <span class="file-name">{{ node.name }}</span>
              <span v-if="node.size" class="file-size">{{ node.size }}</span>
            </div>
          </aside>
        </div>
      </template>
    </div>

    <template #footer>
      <UiButton size="small" @click="emit('close')">
        关闭
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped lang="scss">
.preview-body {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-height: 220px;
}

.preview-meta {
  display: flex;
  align-items: center;
  gap: 6px;
}

.preview-columns {
  display: flex;
  gap: 10px;
  min-height: 0;
}

.markdown {
  flex: 1;
  min-width: 0;
  max-height: 420px;
  margin: 0;
  overflow: auto;
  padding: 10px 12px;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  background: var(--color-well);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.7;
  white-space: pre-wrap;
  word-break: break-word;
}

.file-tree {
  width: 220px;
  flex: none;
  max-height: 420px;
  overflow-y: auto;
  border: 1px solid var(--color-border-light);
  border-radius: var(--radius-sm);
  padding: 6px 8px;
}

.file-row {
  display: flex;
  align-items: center;
  gap: 6px;
  height: 22px;
  font-size: 11px;
}

.file-kind {
  color: var(--color-text-tertiary);
  width: 10px;
}

.file-name {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.file-size {
  font-size: 10px;
  color: var(--color-text-tertiary);
  font-variant-numeric: tabular-nums;
}

.cell-muted {
  margin: 0;
  font-size: 11px;
  color: var(--color-text-tertiary);
}

.dialog-error {
  margin: 0;
  font-size: 12px;
  color: var(--color-error);
}
</style>
