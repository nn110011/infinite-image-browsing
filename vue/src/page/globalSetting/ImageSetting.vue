<script setup lang="ts">
import { t } from '@/i18n'
import { useGlobalStore, type PreviewInitialZoom } from '@/store/useGlobalStore'
import { useViewedStore } from '@/store/useViewedStore'
import { message } from 'ant-design-vue'
import NumInput from '@/components/numInput.vue'
import GridCellLevelSlider from '@/components/gridCellLevelSlider.vue'
import { nearestGridCellLevel } from '@/util/gridCellLevel'
import sampleImg from './sample.webp'
import { computed, ref } from 'vue'
import { watch } from 'vue'
import { debounce } from 'lodash-es'

function reduceImageResolution (imagePath: string, scaleFactor: number) {
  return new Promise<string>(resolve => {
    const img = new Image()
    img.onload = () => {
      const canvas = document.createElement('canvas')
      canvas.width = img.width * scaleFactor
      canvas.height = img.height * scaleFactor
      const ctx = canvas.getContext('2d')
      ctx!.drawImage(img, 0, 0, canvas.width, canvas.height)
      resolve(canvas.toDataURL())
    }
    img.src = imagePath
  })
}

const g = useGlobalStore()
const viewedStore = useViewedStore()
const onClearViewed = () => {
  viewedStore.clearViewed()
  message.success(t('viewedHistoryCleared'))
}
const previewInitialZoomOptions = computed<{ label: string, value: PreviewInitialZoom }[]>(() => [
  { value: 'shrinkToFit', label: t('previewInitialZoomShrinkToFit') },
  { value: 'fit', label: t('previewInitialZoomFit') },
  { value: 'oneToOne', label: t('previewInitialZoomOneToOne') }
])
/** 档位对应的目标像素宽，仅用于设置页的预览图 */
const previewWidth = computed(() => nearestGridCellLevel(g.defaultGridCellWidth))
const thuImg = ref('')
watch(() => [g.enableThumbnail, g.gridThumbnailResolution], debounce(async () => {
  if (g.enableThumbnail) {
    thuImg.value = await reduceImageResolution(sampleImg, g.gridThumbnailResolution / 1024)
  }
}, 300), { immediate: true, deep: true })


</script>
<template>
  <a-form-item :label="t('defaultGridCellWidth')">
    <GridCellLevelSlider v-model:value="g.defaultGridCellWidth" />
  </a-form-item>
  <a-form-item :label="t('useThumbnailPreview')">
    <a-switch v-model:checked="g.enableThumbnail" />
  </a-form-item>
  <a-form-item :label="t('thumbnailResolution')" v-if="g.enableThumbnail">
    <NumInput v-model="g.gridThumbnailResolution" :min="256" :max="1024" :step="64" />
  </a-form-item>
  <a-form-item :label="t('livePreview')">
    <div>
      <img :width="previewWidth" :height="previewWidth" :src="g.enableThumbnail ? thuImg : sampleImg">
    </div>
  </a-form-item>
  <a-form-item :label="t('defaultShowChangeIndicators')">
    <a-switch v-model:checked="g.defaultChangeIndchecked" />
  </a-form-item>
  <a-form-item v-if="g.defaultChangeIndchecked" :label="t('defaultSeedAsChange')">
    <a-switch v-model:checked="g.defaultSeedChangeChecked" />
  </a-form-item>
  <a-form-item :label="t('gridShowOnThumbnail')">
    <a-checkbox v-model:checked="g.gridShowFileName">{{ t('gridFileName') }}</a-checkbox>
    <a-checkbox v-model:checked="g.gridShowFileInfo">{{ t('gridFileInfo') }}</a-checkbox>
    <a-checkbox v-model:checked="g.gridShowChangeIndicator">{{ t('gridChangeIcons') }}</a-checkbox>
  </a-form-item>
  <a-form-item :label="t('highlightViewedFiles')">
    <a-switch v-model:checked="g.highlightViewedFiles" />
    <a-button size="small" style="margin-left: 16px" @click="onClearViewed">
      {{ t('clearViewedHistory') }} ({{ viewedStore.viewed.size }})
    </a-button>
  </a-form-item>
  <a-form-item :label="t('showTiktokViewButton')">
    <a-switch v-model:checked="g.showTiktokViewButton" />
  </a-form-item>
  <a-form-item :label="t('showAiOrganizeButton')">
    <a-switch v-model:checked="g.showAiOrganizeButton" />
  </a-form-item>
  <a-form-item :label="t('tagFilterMutedTags')">
    <a-select v-model:value="g.promptTagFilterMuted" mode="tags" :open="false" :token-separators="[',']"
      style="width: 100%" />
    <div class="muted-hint">{{ t('tagFilterMutedTagsHint') }}</div>
  </a-form-item>
  <a-form-item :label="t('previewMaskBackgroundOpacity')">
    <NumInput :min="0" :max="1" :step="0.05" v-model="g.previewBgOpacity" />
  </a-form-item>
  <a-form-item :label="t('previewInitialZoom')">
    <a-select v-model:value="g.previewInitialZoom" :options="previewInitialZoomOptions" style="width: 280px" />
  </a-form-item>
</template>
<style lang="scss" scoped>
.muted-hint {
  font-size: 12px;
  opacity: 0.65;
  margin-top: 4px;
}
</style>
