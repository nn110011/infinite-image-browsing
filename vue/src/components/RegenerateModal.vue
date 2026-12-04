<script setup lang="ts">
import { ref } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { message } from 'ant-design-vue'
import { t } from '@/i18n'
import { getImageGenerationInfo } from '@/api'
import { useGlobalEventListen } from '@/util'

/**
 * Regenerate: edit the prompt/parameters of an image and generate it in txt2img.
 * Unlike the prompt editor this never writes to the image file.
 * The txt2img side (waiting for generate forever, restoring the settings) is in vue/index.tpl.js.
 */

// own channel object: importing page/fileTransfer/hooks would create pinia stores before the app installs pinia
const imgTransferBus = new BroadcastChannel('iib-image-transfer-bus')

const show = ref(false)
const fileName = ref('')
const positivePrompt = ref('')
const negativePrompt = ref('')
const params = ref('')
const randomSeed = ref(false)
// batch count runs one after another (each run gets its own Dynamic Prompts prompt), batch size runs in parallel
const batchCount = useLocalStorage('iib://regenerate_batch_count', 1)
const batchSize = useLocalStorage('iib://regenerate_batch_size', 1)
// height of the positive prompt box, kept after the user resizes it
const positiveHeight = useLocalStorage('iib://regenerate_positive_height', '40vh')
const rememberPositiveHeight = (e: MouseEvent) => {
  const el = e.target as HTMLElement
  if (el?.offsetHeight) positiveHeight.value = `${el.offsetHeight}px`
}
const toBatchValue = (v: unknown) => Math.min(100, Math.max(1, Math.floor(Number(v) || 1)))

// infotext layout: prompt lines, "Negative prompt: ..." lines, then the "Steps: ..." line (and lines after it)
const splitInfotext = (info: string) => {
  const lines = info.replace(/\r\n/g, '\n').split('\n')
  let paramsIdx = -1
  for (let i = lines.length - 1; i >= 0; i--) {
    if (/^Steps: /.test(lines[i])) {
      paramsIdx = i
      break
    }
  }
  if (paramsIdx === -1) paramsIdx = lines.length
  let negIdx = lines.findIndex((line, i) => i < paramsIdx && line.startsWith('Negative prompt:'))
  if (negIdx === -1) negIdx = paramsIdx
  const neg = lines.slice(negIdx, paramsIdx).join('\n').replace(/^Negative prompt:\s?/, '')
  return {
    prompt: lines.slice(0, negIdx).join('\n'),
    negativePrompt: neg,
    params: lines.slice(paramsIdx).join('\n')
  }
}

// "Template" / "Negative Template" written by Dynamic Prompts, from the parameters line(s) (same rule as webui's re_param)
const readTemplates = (paramsText: string) => {
  const res: { positive?: string, negative?: string } = {}
  const re = /\s*([\w\s\-/]+):\s*("(?:\\.|[^\\"])+"|[^,]*)(?:,|$)/g
  for (const m of paramsText.matchAll(re)) {
    const key = m[1].trim()
    if (key !== 'Template' && key !== 'Negative Template') continue
    let value = m[2].trim()
    if (value.startsWith('"') && value.endsWith('"')) {
      try {
        value = JSON.parse(value)
      } catch (e) {
        value = value.slice(1, -1)
      }
    }
    if (key === 'Template') res.positive = value
    else res.negative = value
  }
  return res
}

const isCommentLine = (line: string) => /^\s*(#|\/\/)/.test(line)
// a line that can come out differently: a {a|b} choice or a __wildcard__
const hasVariant = (line: string) => /\{[^}]*\}|__[^_\s][^\s]*?__/.test(line)
const same = (a: string, b: string) => a.trimEnd() === b.trimEnd()
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// the lines a template line can produce, as a regexp: {a|b} -> one of the options, __x__ -> anything
const variantRe = (tpl: string) => {
  let src = ''
  let rest = tpl
  const token = /\{([^{}]*)\}|__[^_\s][^\s]*?__/
  for (let m = token.exec(rest); m; m = token.exec(rest)) {
    src += escapeRe(rest.slice(0, m.index))
    if (m[1] === undefined || m[1].includes('$$')) {
      src += '.*'
    } else {
      // "0.5::option" weights; nested choices or wildcards inside an option match anything
      const opts = m[1].split('|').map((o) => o.replace(/^\s*[\d.]+::/, '').trim())
      src += '(?:' + opts.map((o) => (/[{}]|__/.test(o) ? '.*' : escapeRe(o))).join('|') + ')'
    }
    rest = rest.slice(m.index + m[0].length)
  }
  src += escapeRe(rest)
  // spacing and commas around a choice are not reliable after expansion
  src = src.replace(/\s+/g, '\\s*').replace(/,/g, ',?')
  try {
    return new RegExp('^\\s*' + src + '\\s*$')
  } catch (e) {
    return /^.*$/
  }
}

/**
 * Keep the final prompt and add, as comment lines, only the template lines that hold a choice
 * ({a|b} or __wildcard__), each one right above the line it was expanded into.
 * Lines of the template that were comments already are put back as they were.
 * webui removes comment lines when generating.
 */
const addTemplateComments = (prompt: string, template?: string) => {
  if (!template || template.trim() === prompt.trim()) return prompt
  const p = prompt.split('\n')
  const t = template.replace(/\r\n/g, '\n').split('\n')
  const res = t.map((l) => (hasVariant(l) && !isCommentLine(l) ? variantRe(l) : null))
  // score of matching template line i with prompt line j: same text > produced by its choice > none
  const score = (i: number, j: number) => {
    if (isCommentLine(t[i])) return 0
    if (same(t[i], p[j])) return t[i].trim() ? 3 : 1
    return res[i]?.test(p[j]) ? 2 : 0
  }
  // best in-order matching of template lines to prompt lines
  const n = t.length
  const m = p.length
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0))
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      const s = score(i, j)
      dp[i][j] = Math.max(s ? dp[i + 1][j + 1] + s : 0, dp[i + 1][j], dp[i][j + 1])
    }
  }
  const out: string[] = []
  let pending: string[] = [] // comments of template lines with no line of their own
  const flush = () => {
    out.push(...pending)
    pending = []
  }
  const commentOf = (tpl: string) => (isCommentLine(tpl) ? tpl : hasVariant(tpl) ? `# ${tpl}` : null)
  let i = 0
  let j = 0
  while (i < n || j < m) {
    const s = i < n && j < m ? score(i, j) : 0
    if (s && dp[i][j] === dp[i + 1][j + 1] + s) {
      flush()
      if (s === 2) out.push(`# ${t[i]}`)
      out.push(p[j])
      i++
      j++
    } else if (i < n && (j >= m || dp[i + 1][j] >= dp[i][j + 1])) {
      const c = commentOf(t[i])
      if (c) pending.push(c)
      i++
    } else {
      flush()
      out.push(p[j])
      j++
    }
  }
  flush()
  return out.join('\n')
}

const buildInfotext = () => {
  let p = params.value.trim()
  if (randomSeed.value) {
    p = /(^|, )Seed: -?\d+/.test(p) ? p.replace(/(^|, )Seed: -?\d+/, '$1Seed: -1') : p
  }
  return `${positivePrompt.value.trim()}\nNegative prompt: ${negativePrompt.value.trim()}\n${p}`.trim()
}

useGlobalEventListen('openRegenerateModal', async (data: { file: { name: string, fullpath: string }, withTemplate?: boolean }) => {
  fileName.value = data.file.name
  let info = ''
  try {
    info = await getImageGenerationInfo(data.file.fullpath)
  } catch (error) {
    console.error('Failed to fetch prompt:', error)
  }
  const parts = splitInfotext(info ?? '')
  positivePrompt.value = parts.prompt
  negativePrompt.value = parts.negativePrompt
  params.value = parts.params
  if (data.withTemplate) {
    const tpl = readTemplates(parts.params)
    if (tpl.positive === undefined && tpl.negative === undefined) {
      message.info(t('regenerateNoTemplate'))
    }
    positivePrompt.value = addTemplateComments(parts.prompt, tpl.positive)
    negativePrompt.value = addTemplateComments(parts.negativePrompt, tpl.negative)
  }
  show.value = true
})

const statusText: Record<string, () => string> = {
  waiting: () => t('regenerateWaiting'),
  generating: () => t('regenerateGenerating')
}

const handleGenerate = () => {
  if (!positivePrompt.value.trim()) {
    message.error(t('positivePromptRequired'))
    return
  }
  const containerId = (parent as any).IIB_container_id
  if (typeof containerId !== 'string') {
    message.error(t('regenerateNotAvailable'))
    return
  }
  const reqId = `${Date.now()}-${Math.random()}`
  const key = `iib-regenerate-${reqId}`
  const onMessage = (ev: MessageEvent) => {
    const data = ev.data
    if (typeof data !== 'object' || data?.event !== 'regenerate_status' || data.reqId !== reqId) return
    if (data.status === 'done') {
      message.success({ content: t('regenerateDone'), key, duration: 3 })
      imgTransferBus.removeEventListener('message', onMessage)
    } else if (data.status === 'error') {
      message.error({ content: t('regenerateFailed', { detail: data.detail ?? '' }), key, duration: 6 })
      imgTransferBus.removeEventListener('message', onMessage)
    } else if (statusText[data.status]) {
      message.loading({ content: statusText[data.status](), key, duration: 0 })
    }
  }
  imgTransferBus.addEventListener('message', onMessage)
  message.loading({ content: t('regenerateGenerating'), key, duration: 0 })
  // the container id makes only the webui page this IIB lives in react (other browser tabs ignore it)
  imgTransferBus.postMessage({
    IIB_container_id: containerId,
    event: 'regenerate_txt2img',
    reqId,
    info: buildInfotext(),
    batchCount: toBatchValue(batchCount.value),
    batchSize: toBatchValue(batchSize.value)
  })
  show.value = false
}
</script>

<template>
  <a-modal v-model:visible="show" :title="t('regenerateTitle', { name: fileName })" :width="'70vw'"
    :footer="null" :maskClosable="true" destroyOnClose :style="{ top: '16px', paddingBottom: 0 }">
    <div class="regenerate-modal" @wheel.stop @keydown.stop @keyup.stop @keypress.stop
      @keydown.ctrl.enter.prevent="handleGenerate" @keydown.meta.enter.prevent="handleGenerate">
      <div class="regen-scroll">
      <div class="editor-section">
        <div class="section-label">{{ t('positivePrompt') }}</div>
        <!-- resizable by its bottom edge; the height is remembered -->
        <a-textarea v-model:value="positivePrompt" class="positive-input" :style="{ height: positiveHeight }"
          @mouseup="rememberPositiveHeight" />
      </div>
      <div class="editor-section">
        <div class="section-label">{{ t('negativePrompt') }}</div>
        <a-textarea v-model:value="negativePrompt" :autoSize="{ minRows: 2, maxRows: 6 }" />
      </div>
      <div class="editor-section">
        <div class="section-label">{{ t('regenerateParams') }}</div>
        <a-textarea v-model:value="params" :autoSize="{ minRows: 2, maxRows: 8 }" />
      </div>
      </div>
      <div class="modal-footer">
        <a-checkbox v-model:checked="randomSeed">{{ t('regenerateRandomSeed') }}</a-checkbox>
        <div class="spacer" />
        <span class="batch-label">{{ t('regenerateBatchCount') }}</span>
        <a-input-number v-model:value="batchCount" :min="1" :max="100" :precision="0" size="small" class="batch-input" />
        <span class="batch-label">{{ t('regenerateBatchSize') }}</span>
        <a-input-number v-model:value="batchSize" :min="1" :max="8" :precision="0" size="small" class="batch-input" />
        <a-button @click="show = false">{{ t('cancel') }}</a-button>
        <a-button type="primary" @click="handleGenerate" title="Ctrl+Enter">{{ t('regenerateStart') }}</a-button>
      </div>
    </div>
  </a-modal>
</template>

<style scoped lang="scss">
// the dialog fills the window height; the fields scroll, the buttons below them stay in view
.regenerate-modal {
  display: flex;
  flex-direction: column;
  gap: 12px;
  height: calc(100vh - 130px);
  min-height: 300px;
}

.regen-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
  padding-right: 4px;

  // keep each block at its own height and scroll instead (short windows squeezed them over each other)
  > * {
    flex-shrink: 0;
  }
}

.positive-input {
  min-height: 120px;
  resize: vertical;
  font-size: 13px;
}

.editor-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.section-label {
  font-size: 12px;
  color: var(--zp-primary);
  font-weight: 500;
}

.modal-footer {
  flex-shrink: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding-top: 8px;
  border-top: 1px solid var(--zp-secondary-variant-background);

  .spacer {
    flex: 1;
  }

  .batch-label {
    font-size: 12px;
    color: var(--zp-secondary);
  }

  .batch-input {
    width: 64px;
  }
}
</style>
