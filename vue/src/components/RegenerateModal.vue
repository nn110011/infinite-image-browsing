<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount } from 'vue'
import { useLocalStorage } from '@vueuse/core'
import { message } from 'ant-design-vue'
import { t } from '@/i18n'
import { apiBase, getImageGenerationInfo } from '@/api'
import { useGlobalEventListen, isImageFile } from '@/util'
import { readTemplates } from '@/util/promptTemplate'

/**
 * Regenerate: edit the prompt/parameters of an image and generate it in txt2img.
 * Unlike the prompt editor this never writes to the image file.
 * The txt2img side (waiting for generate forever, restoring the settings) is in vue/index.tpl.js.
 */

// own channel object: importing page/fileTransfer/hooks would create pinia stores before the app installs pinia
const imgTransferBus = new BroadcastChannel('iib-image-transfer-bus')

const show = ref(false)
const fileName = ref('')
const imageUrl = ref('')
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
// width of the image pane in % of the dialog, set by dragging the bar between image and editor
const imageRatio = useLocalStorage('iib://regenerate_image_ratio', 45)
const layoutEl = ref<HTMLElement>()
const dragging = ref(false)
const startResize = (e: MouseEvent) => {
  e.preventDefault()
  dragging.value = true
  const onMove = (ev: MouseEvent) => {
    const rect = layoutEl.value?.getBoundingClientRect()
    if (!rect?.width) return
    const ratio = ((ev.clientX - rect.left) / rect.width) * 100
    imageRatio.value = Math.round(Math.min(80, Math.max(15, ratio)) * 10) / 10
  }
  const onUp = () => {
    dragging.value = false
    window.removeEventListener('mousemove', onMove)
    window.removeEventListener('mouseup', onUp)
  }
  window.addEventListener('mousemove', onMove)
  window.addEventListener('mouseup', onUp)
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

const isCommentLine = (line: string) => /^\s*(#|\/\/)/.test(line)
// a line that can come out differently: a {a|b} choice or a __wildcard__
const hasVariant = (line: string) => /\{[^}]*\}|__[^_\s][^\s]*?__/.test(line)
const same = (a: string, b: string) => a.trimEnd() === b.trimEnd()
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

// what a piece of a template can produce, as regexp source: {a|b} -> one of the options, __x__ -> anything
const variantSrc = (tpl: string) => {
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
  return src.replace(/\s+/g, '\\s*').replace(/,/g, '\\s*,?\\s*')
}

// the lines a template line can produce, as a regexp
const variantRe = (tpl: string) => {
  try {
    return new RegExp('^\\s*' + variantSrc(tpl) + '\\s*$')
  } catch (e) {
    return /^.*$/
  }
}

// parts of a line between commas; commas inside {} () [] stay in their part
const splitTopLevel = (s: string) => {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let k = 0; k < s.length; k++) {
    const c = s[k]
    if (c === '\\') k++
    else if ('{(['.includes(c)) depth++
    else if ('})]'.includes(c)) depth = Math.max(0, depth - 1)
    else if (c === ',' && depth === 0) {
      parts.push(s.slice(start, k))
      start = k + 1
    }
  }
  parts.push(s.slice(start))
  return parts
}

/**
 * A prompt line produced by a template line with a choice, laid out so that only the choice is
 * commented: the tags before it, a blank line, "# <tag before>, <choice>", what it expanded to,
 * a blank line, the tags after it. Returns null when the line does not match the template.
 */
const splitVariantLine = (tpl: string, line: string) => {
  const parts = splitTopLevel(tpl)
  if (!parts.some((p) => hasVariant(p))) return null
  let m: RegExpMatchArray | null = null
  try {
    m = line.match(new RegExp('^' + parts.map((p) => `\\s*(${variantSrc(p)})\\s*`).join(',') + '$'))
  } catch (e) {
    return null
  }
  if (!m) return null
  const blocks: string[][] = []
  let plain: string[] = []
  parts.forEach((part, k) => {
    const text = m![k + 1].trim()
    if (!hasVariant(part)) {
      plain.push(text)
      return
    }
    if (plain.length) blocks.push([plain.join(', ') + ','])
    plain = []
    const before = k > 0 ? parts[k - 1].trim() : ''
    blocks.push([`# ${before ? `${before}, ` : ''}${part.trim()}`, text])
  })
  const tail = plain.join(', ').trim()
  if (tail && tail !== ',') blocks.push([tail])
  else if (plain.length) blocks[blocks.length - 1][1] += ',' // the line ended with a comma
  return blocks.map((b) => b.join('\n')).join('\n\n')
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
      out.push(s === 2 ? splitVariantLine(t[i], p[j]) ?? `# ${t[i]}\n${p[j]}` : p[j])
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

type RegenFile = { name: string, fullpath: string, date?: string }

// images of the view the dialog was opened from: left/right arrows move through them
let navFiles: RegenFile[] = []
let navIdx = -1
let withTemplate = false
let loadSeq = 0
let onClose: ((fullpath?: string) => void) | undefined
let onDelete: ((file: RegenFile) => Promise<boolean>) | undefined
let deleting = false

const loadFile = async (file: RegenFile) => {
  const seq = ++loadSeq
  fileName.value = file.name
  // same url as toRawFileUrl (util/file); the date makes a rewritten file load again
  imageUrl.value = `${apiBase.value}/file?path=${encodeURIComponent(file.fullpath)}` +
    (file.date ? `&t=${encodeURIComponent(file.date)}` : '')
  let info = ''
  try {
    info = await getImageGenerationInfo(file.fullpath)
  } catch (error) {
    console.error('Failed to fetch prompt:', error)
  }
  if (seq !== loadSeq) return // a later image was chosen meanwhile
  const parts = splitInfotext(info ?? '')
  positivePrompt.value = parts.prompt
  negativePrompt.value = parts.negativePrompt
  params.value = parts.params
  if (withTemplate) {
    const tpl = readTemplates(parts.params)
    if (tpl.positive === undefined && tpl.negative === undefined) {
      message.info({ content: t('regenerateNoTemplate'), key: 'iib-regenerate-no-template' })
    }
    positivePrompt.value = addTemplateComments(parts.prompt, tpl.positive)
    negativePrompt.value = addTemplateComments(parts.negativePrompt, tpl.negative)
  }
}

useGlobalEventListen('openRegenerateModal', async (data: {
  file: RegenFile, withTemplate?: boolean, files?: RegenFile[], idx?: number,
  onClose?: (fullpath?: string) => void, onDelete?: (file: RegenFile) => Promise<boolean>
}) => {
  withTemplate = !!data.withTemplate
  onClose = data.onClose
  onDelete = data.onDelete
  navFiles = data.files ?? [data.file]
  navIdx = navFiles[data.idx ?? -1]?.fullpath === data.file.fullpath
    ? data.idx!
    : navFiles.findIndex((f) => f.fullpath === data.file.fullpath)
  await loadFile(data.file)
  show.value = true
})

watch(show, (v) => {
  if (v) return
  const file = navFiles[navIdx]
  const cb = onClose
  onClose = undefined
  onDelete = undefined
  cb?.(file?.fullpath)
})

const moveImage = (step: 1 | -1) => {
  let next = navIdx + step
  while (navFiles[next] && !isImageFile(navFiles[next].name)) next += step
  if (!navFiles[next]) return
  navIdx = next
  loadFile(navFiles[next])
}

// Delete key: delete the image shown, then show the next one (the previous one at the end)
const deleteCurrent = async () => {
  const file = navFiles[navIdx]
  if (!file || !onDelete || deleting) return
  deleting = true
  try {
    if (!(await onDelete(file))) return
  } catch (error) {
    console.error('Failed to delete:', error)
    return
  } finally {
    deleting = false
  }
  if (navFiles[navIdx]?.fullpath !== file.fullpath) return // moved meanwhile
  navFiles = navFiles.filter((f) => f.fullpath !== file.fullpath)
  let next = Math.min(navIdx, navFiles.length - 1)
  while (navFiles[next] && !isImageFile(navFiles[next].name)) next++
  if (!navFiles[next]) {
    next = Math.min(navIdx, navFiles.length) - 1
    while (navFiles[next] && !isImageFile(navFiles[next].name)) next--
  }
  if (!navFiles[next]) {
    navIdx = -1
    show.value = false
    return
  }
  navIdx = next
  loadFile(navFiles[next])
}

// left/right arrows switch the image and Delete deletes it, except while typing in a field
// (there they move the text cursor / delete text).
// Capture on window, so the fullscreen view behind the dialog does not react as well.
const onNavKey = (e: KeyboardEvent) => {
  if (!show.value || !['ArrowLeft', 'ArrowRight', 'Delete'].includes(e.key)) return
  if (e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return
  const el = e.target as HTMLElement | null
  if (el && (el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName))) return
  // keys of the delete confirmation dialog are its own
  if (deleting) return
  e.preventDefault()
  e.stopPropagation()
  if (e.key === 'Delete') deleteCurrent()
  else moveImage(e.key === 'ArrowRight' ? 1 : -1)
}
onMounted(() => window.addEventListener('keydown', onNavKey, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onNavKey, true))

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
  <!-- no title bar, to leave the height to the image and the prompt: the file name is next to Parameters.
       Closed by Cancel, Esc or a click outside -->
  <a-modal v-model:visible="show" :width="'96vw'" :closable="false"
    :footer="null" :maskClosable="true" destroyOnClose :style="{ top: '16px', paddingBottom: 0 }"
    :bodyStyle="{ padding: '16px' }">
    <!-- the source image on the left, the editor on the right -->
    <div class="regen-layout" ref="layoutEl" :class="{ dragging }" @wheel.stop @keydown.stop @keyup.stop @keypress.stop
      @keydown.ctrl.enter.prevent="handleGenerate" @keydown.meta.enter.prevent="handleGenerate">
    <template v-if="imageUrl">
      <div class="regen-image" :style="{ flexBasis: `${imageRatio}%` }">
        <img :src="imageUrl" :alt="fileName" />
      </div>
      <!-- drag to change the width of the image and the editor -->
      <div class="regen-splitter" @mousedown="startResize" />
    </template>
    <div class="regenerate-modal">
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
        <div class="section-label params-label">
          <span>{{ t('regenerateParams') }}</span>
          <span class="file-name" :title="fileName">filename: {{ fileName }}</span>
        </div>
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
    </div>
  </a-modal>
</template>

<style scoped lang="scss">
// the dialog fills the window height; the fields scroll, the buttons below them stay in view
.regen-layout {
  display: flex;
  height: calc(100vh - 64px);
  min-height: 300px;
}

.params-label {
  display: flex;
  align-items: baseline;
  gap: 16px;

  .file-name {
    flex: 1;
    min-width: 0;
    text-align: right;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-weight: 400;
    color: var(--zp-secondary);
    user-select: text;
  }
}

.regen-layout.dragging {
  cursor: col-resize;
  user-select: none;
}

.regen-splitter {
  flex: 0 0 16px;
  cursor: col-resize;
  position: relative;

  &::after {
    content: '';
    position: absolute;
    top: 0;
    bottom: 0;
    left: 7px;
    width: 2px;
    border-radius: 1px;
    background: var(--zp-secondary-variant-background);
  }

  &:hover::after,
  .dragging &::after {
    background: var(--zp-primary);
  }
}

.regen-image {
  flex: 0 0 45%;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--zp-secondary-background);
  border-radius: 4px;
  overflow: hidden;

  img {
    max-width: 100%;
    max-height: 100%;
    object-fit: contain;
  }
}

.regenerate-modal {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 12px;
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
