import { useGlobalStore, type FileTransferTabPane  } from '@/store/useGlobalStore'
import { useImgSliStore } from '@/store/useImgSli'
import { onLongPress } from '@vueuse/core'
import { ref, computed, watch, reactive } from 'vue'
import {
  createTypedShareStateHook,
  delay,
  typedEventEmitter
} from 'vue3-ts-util'
import { type FileNodeInfo } from '@/api/files'
import { computeSortedFiles } from '../sortedFiles'
import { applyTagFilter, isTagFilterActive, type TagFilter } from '../tagFilter'
import { last, range } from 'lodash-es'
import * as Path from '@/util/path'
import { useTagStore } from '@/store/useTagStore'
import { usePromptTagStore } from '@/store/usePromptTagStore'
import { useViewedStore } from '@/store/useViewedStore'
import { useBatchDownloadStore } from '@/store/useBatchDownloadStore'
import { Walker } from '../walker'
import { applyFolderSortChoice, normalizeFolderKey, resolveFolderSort, resolveFolderSortHint, type FolderSortHint } from '../folderSort'
import { getVisibleRange } from '@/util/scroller'

export const stackCache = new Map<string, Page[]>()

export const global = useGlobalStore()
export const batchDownload = useBatchDownloadStore()
export const tagStore = useTagStore()
export const promptTagStore = usePromptTagStore()
/** where applyTagFilter looks the tags up */
export const viewedStore = useViewedStore()
export const tagFilterSources = {
  custom: tagStore.tagMap,
  prompt: promptTagStore.tagMap,
  // getter: the store replaces the Map on clear / other tab; read inside computed so it tracks
  get viewed () { return viewedStore.viewed }
}
export const sli = useImgSliStore()
export const imgTransferBus = new BroadcastChannel('iib-image-transfer-bus')
export const { eventEmitter: events, useEventListen } = typedEventEmitter<{
  removeFiles (_: { paths: string[]; loc: string }): void
  /** reload the views that show this folder */
  refreshLocation (_: { loc: string }): void
}>()



export * from './useLocation'
export * from './usePreview'
export * from './useFilesDisplay'
export * from './useFileTransfer'
export * from './useFileItemActions'
export * from './useGenInfoDiff'



export interface Scroller {
  /**
   * vue-virtual-scroller v3 暴露的「已分配 view」列表（按 nr.index 排序）。
   * 用于推算当前渲染窗口范围，替代 v2 时代的内部字段 $_startIndex / $_endIndex。
   */
  visiblePool?: Array<{ nr: { index: number, used: boolean } }>
  /** v3 expose 出来的根元素（用于实测内容盒宽度算列数） */
  el?: HTMLElement
  scrollToItem (idx: number): void
}

export const { useHookShareState } = createTypedShareStateHook(
  (_inst, { images }) => {
    const props = ref<Props>({ tabIdx: -1, paneIdx: -1 })
    const currPage = computed(() => last(stack.value))
    const stack = ref<Page[]>([])
    const basePath = computed(() =>
      stack.value.map((v) => v.curr).slice(global.conf?.is_win && props.value.mode !== 'scanned-fixed' ? 1 : 0)
    )
    const currLocationScannedOnlyAvailable = computed(() => Path.join(...basePath.value))
    const currLocation = computed(() => {
      if(props.value.mode === 'scanned-fixed') return stack.value?.[0]?.curr ?? ''
      if(props.value.mode === 'walk') return props.value.path ?? ''
      return stack.value.length === 1  ? '/' : currLocationScannedOnlyAvailable.value
    })
    const sortMethod = ref(global.defaultSortingMethod)
    const walker = ref(props.value.mode == 'walk' ? new Walker(props.value.path!, sortMethod.value) : undefined)
    // Automatic: while remembered sorting is on and the pane shows a folder (not search results), the pane follows the
    // map for its folder: on a change of folder, of the map (another pane, "Apply to all folders") or of the setting.
    // Assigns the ref directly, so it is never saved as a user choice.
    // Not sync: Vue 3.3 triggers in the middle of stack.value.pop() (after deleting the last page, before setting the
    // length), and the computed reads currLocation, which reads that stack, so it would throw out of back().
    const folderSortResolved = computed(() => {
      if (images.value || !currLocation.value || !global.rememberSortPerFolder) return undefined
      return resolveFolderSort(global.folderSortMethods, currLocation.value, global.defaultSortingMethod)
    })
    watch(folderSortResolved, (method) => {
      if (method !== undefined) sortMethod.value = method
    }, { immediate: true })
    // Post flush: the watcher above has set the resolved sorting by then, so the walker is built once with it. With
    // pre flush the order of the two watchers depends on how the pane is mounted (a pane mounted inside a flush, like
    // the async stack view, runs this one first) and the walker was built twice, with the old and the resolved sorting.
    watch([() => props.value.mode, () => props.value.path, sortMethod], async ([mode, path, method]) => {
      if (mode === 'walk') {
        walker.value = new Walker(path!, method)
        stack.value = [{ files: [], curr: path!  }]
        await delay()
        await walker.value?.reset()
        events.eventEmitter.emit('loadNextDir')
      } else {
        walker.value = undefined
      }
    }, { flush: 'post' })
    // User-facing: the select writes here; the choice is saved for the current folder.
    const userSortMethod = computed({
      get: () => sortMethod.value,
      set (method) {
        sortMethod.value = method
        const key = normalizeFolderKey(currLocation.value)
        if (global.rememberSortPerFolder && !images.value && key) {
          applyFolderSortChoice(global.folderSortMethods, key, method, global.defaultSortingMethod)
        }
      }
    })

    // Toolbar hint: shown only when the pane's method differs from the default and comes from a remembered entry.
    const folderSortHint = computed<FolderSortHint | null>(() => {
      if (images.value || !global.rememberSortPerFolder || !currLocation.value) return null
      return resolveFolderSortHint(global.folderSortMethods, currLocation.value, sortMethod.value, global.defaultSortingMethod)
    })

    const deletedFiles = reactive(new Set<string>())
    watch(currPage, () => deletedFiles.clear())
    /** 当前视图的标签过滤（每个 pane 各自一份，切换目录不清除） */
    const tagFilter = ref<TagFilter>({ values: [], mode: 'and' })
    const tagFilterActive = computed(() => isTagFilterActive(tagFilter.value))
    /** 全屏预览正停在的文件：标签过滤下它即使不再匹配也先保留，见 applyTagFilter */
    const previewKeepPath = ref<string>()
    /** 标签过滤之前的列表（类型过滤 + 排序 + 本地删除） */
    const unfilteredFiles = computed(() => {
      if (images.value) {
        return images.value
      }

      if (walker.value) {
        return walker.value.images.filter(v => !deletedFiles.has(v.fullpath))
      }
      if (!currPage.value) {
        return []
      }
      // 过滤/排序逻辑与 useLocation 的「预览是否还能存活」判断共用一份实现
      return computeSortedFiles(
        currPage.value.files ?? [],
        sortMethod.value,
        global.fileTypeFilter,
        deletedFiles
      )
    })
    const sortedFiles = computed(() =>
      applyTagFilter(unfilteredFiles.value, tagFilter.value, tagFilterSources, previewKeepPath.value)
    )
    const multiSelectedIdxs = ref([] as number[])
    const previewIdx = ref(-1)

    const canLoadNext = computed(() => walker.value ? !walker.value.isCompleted : false)

    const spinning = ref(false)

    const previewing = ref(false)

    // previewKeepPath 跟着「正在预览的那张」走。sync：previewIdx 一变就要更新，
    // 否则 sortedFiles 会按旧的 keepPath 重算一次，下标对不上
    watch([previewing, previewIdx], () => {
      previewKeepPath.value = previewing.value ? sortedFiles.value[previewIdx.value]?.fullpath : undefined
    }, { flush: 'sync' })
    // 正在预览的那张从列表里没了（删除、移动、刷新后不在了）：预览顺移到同一下标的那张，
    // keepPath 要立刻跟过去。否则那张一显示就被记为已读，「仅未读」会把它过滤掉，
    // 下一张补上来又被记为已读……一路连锁把整个视图都标成已读。
    // sync：要赶在 FullscreenPreview 记已读之前改好。看 unfilteredFiles 而不是 sortedFiles：
    // keepPath 只会因为不在 unfilteredFiles 里而消失，而 sortedFiles 在标签加载时每写一条都会变
    watch(() => previewing.value && previewKeepPath.value ? unfilteredFiles.value : undefined, (files) => {
      const keep = previewKeepPath.value
      if (!files || !keep || files.some((v) => v.fullpath === keep)) return
      const next = sortedFiles.value
      previewKeepPath.value = next[Math.min(previewIdx.value, next.length - 1)]?.fullpath
    }, { flush: 'sync' })
    // 标签过滤下列表会在预览期间变化（标签陆续加载、上一张取消了标签后被移出），
    // 让 previewIdx 继续指向同一张图
    watch(sortedFiles, (files) => {
      const keep = previewKeepPath.value
      if (!previewing.value || !keep || files[previewIdx.value]?.fullpath === keep) return
      const idx = files.findIndex((v) => v.fullpath === keep)
      if (idx >= 0) previewIdx.value = idx
    })
    // 选中是按下标记的，过滤条件一变下标就对不上了
    watch(tagFilter, () => { multiSelectedIdxs.value = [] }, { deep: true })

    const scroller = ref<Scroller>()

    const getPane = () => {
      return global.tabList?.[props.value.tabIdx]?.panes?.[props.value.paneIdx] as FileTransferTabPane
    }

    const events = typedEventEmitter<{
      loadNextDir (isFullscreenPreview?: boolean): Promise<void>
      refresh (): Promise<void>
      selectAll (): void
      viewableAreaFilesChange(): void
      navigateUp (): void
    }>()
    events.useEventListen('selectAll', () => {
      console.log(`select all 0 -> ${sortedFiles.value.length}`)
      multiSelectedIdxs.value = range(0, sortedFiles.value.length)
    })

    const getViewableAreaFiles = () => {
      const s = scroller.value
      if (s) {
        const { start, end } = getVisibleRange(s)
        const startIdx = Math.max(start - 10, 0)
        return sortedFiles.value.slice(startIdx, end + 10)
      }
      return []
    }
    
    return {
      previewing,
      spinning,
      canLoadNext,
      multiSelectedIdxs,
      previewIdx,
      basePath,
      currLocation,
      currPage,
      stack,
      sortMethod: userSortMethod,
      folderSortHint,
      sortedFiles,
      unfilteredFiles,
      tagFilter,
      tagFilterActive,
      previewKeepPath,
      scroller,
      stackViewEl: ref<HTMLDivElement>(),
      props,
      getPane,
      walker,
      deletedFiles,
      getViewableAreaFiles,
      ...events
    }
  },
  () => ({ images: ref<FileNodeInfo[]>() })
)

export interface Props {
  tabIdx: number
  paneIdx: number
  path?: string
  mode?: 'walk' | 'scanned' | 'scanned-fixed'
  fixed?: boolean
}

export interface Page {
  files: FileNodeInfo[]
  curr: string
  scrollIndex?: number
}


export function useKeepMultiSelect () {
  const { eventEmitter, multiSelectedIdxs, sortedFiles } = useHookShareState().toRefs()
  const onSelectAll = () => eventEmitter.value.emit('selectAll')
  const onReverseSelect = () => {
    multiSelectedIdxs.value = sortedFiles.value.map((_, idx) => idx)
      .filter(v => !multiSelectedIdxs.value.includes(v))
  }
  const onClearAllSelected = () => {
    multiSelectedIdxs.value = []
  }
  return {
    onSelectAll,
    onReverseSelect,
    onClearAllSelected
  }
}






/**
 * 针对移动端端操作优化，使用长按提到右键
 */
export const useMobileOptimization = () => {
  const { stackViewEl } = useHookShareState().toRefs()
  const showMenuIdx = ref(-1)
  onLongPress(stackViewEl, (e) => {
    let fileEl = e.target as HTMLDivElement
    while (fileEl.parentElement) {
      fileEl = fileEl.parentElement as any
      if (fileEl.tagName.toLowerCase() === 'li' && fileEl.classList.contains('file-item-trigger')) {
        const idx = fileEl.dataset?.idx
        if (idx && Number.isSafeInteger(+idx)) {
          showMenuIdx.value = +idx
        }
        return
      }
    }
  })
  return {
    showMenuIdx
  }
}
