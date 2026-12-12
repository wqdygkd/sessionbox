<script setup lang="ts">
// 状态标签：**文字 + 颜色都来自 shared/labels.ts**。
// 旧实现用 UiStatusTag 只渲染一个彩色圆点，用户没法从行内读出击活的是「更新」还是「失效」。
import type { SkillState } from '../../../shared/skill-manager'
import { stateMeta } from '../../../shared/labels'

const props = withDefaults(defineProps<{
  state: SkillState
  /** 只显示文字不带底色（用在很密的行里） */
  plain?: boolean
}>(), {
  plain: false,
})
</script>

<template>
  <UiChip
    :tone="stateMeta(props.state).tone"
    :variant="plain ? 'outline' : 'soft'"
    :title="stateMeta(props.state).hint"
  >
    {{ stateMeta(props.state).label }}
  </UiChip>
</template>
