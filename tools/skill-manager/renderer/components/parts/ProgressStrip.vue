<script setup lang="ts">
// 长任务进度条：后端在 install / check / apply 时按阶段发事件（≥100ms 节流），这里只负责显示。
// 没有进度时整条不渲染——不占版面，也不做「假装在跑」的假动画。
import { computed } from 'vue'
import { PROGRESS_PHASE_LABEL } from '../../../shared/labels'
import { useSkillManagerStore } from '../../stores/skillManager'

const store = useSkillManagerStore()

const progress = computed(() => store.progress)
const phaseLabel = computed(() => (progress.value ? PROGRESS_PHASE_LABEL[progress.value.phase] : ''))
const ratio = computed(() => {
  const item = progress.value
  if (!item?.total || typeof item.current !== 'number') return null
  return Math.min(1, Math.max(0, item.current / item.total))
})
</script>

<template>
  <div v-if="progress" class="progress-strip" role="status">
    <span class="progress-phase">{{ phaseLabel }}</span>
    <span v-if="progress.label" class="progress-label">{{ progress.label }}</span>
    <span v-if="progress.total" class="progress-count">{{ progress.current ?? 0 }}/{{ progress.total }}</span>
    <div class="progress-track">
      <div
        class="progress-fill"
        :class="{ 'is-indeterminate': ratio === null }"
        :style="ratio !== null ? { width: `${ratio * 100}%` } : undefined"
      />
    </div>
  </div>
</template>

<style scoped lang="scss">
.progress-strip {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  height: 26px;
  padding: 0 16px;
  font-size: 11px;
  color: var(--color-text-secondary);
}

.progress-phase {
  font-weight: 500;
}

.progress-label {
  color: var(--color-text-tertiary);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  max-width: 320px;
}

.progress-count {
  font-variant-numeric: tabular-nums;
  color: var(--color-text-tertiary);
}

.progress-track {
  flex: 1;
  height: 3px;
  border-radius: 2px;
  background: var(--color-well);
  overflow: hidden;
}

.progress-fill {
  height: 100%;
  border-radius: 2px;
  background: var(--color-primary);
  transition: width 160ms ease;
}

.is-indeterminate {
  width: 35%;
  animation: progress-slide 1.1s ease-in-out infinite;
}

@keyframes progress-slide {
  0% {
    transform: translateX(-100%);
  }

  100% {
    transform: translateX(320%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .progress-fill {
    transition: none;
  }

  .is-indeterminate {
    animation: none;
    width: 100%;
    opacity: 0.5;
  }
}
</style>
