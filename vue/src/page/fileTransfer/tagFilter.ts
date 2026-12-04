import type { FileNodeInfo } from '@/api/files'
import { normalizePromptTag } from '@/util/promptTags'

export type TagFilterMode = 'and' | 'or'

/**
 * A selected value is either a custom tag (`c:<tag id>`, from the options) or a prompt tag:
 * any other text, compared with the image's prompt tags (see util/promptTags).
 */
export interface TagFilter {
  values: string[]
  mode: TagFilterMode
  /** only files not opened yet (see useViewedStore) */
  unreadOnly?: boolean
}

export const CUSTOM_TAG_PREFIX = 'c:'
export const customTagValue = (id: string | number) => `${CUSTOM_TAG_PREFIX}${id}`

/** tag values selected: what needs the tags of every file in the view */
export const hasTagValues = (filter?: TagFilter) => !!filter && filter.values.length > 0
export const isTagFilterActive = (filter?: TagFilter) => hasTagValues(filter) || !!filter?.unreadOnly

export interface TagFilterSources {
  /** custom tags per path (useTagStore.tagMap) */
  custom: Map<string, { id: string | number }[]>
  /** prompt tags per path (usePromptTagStore.tagMap) */
  prompt: Map<string, Set<string>>
  /** viewed files by path (useViewedStore.viewed), for unreadOnly */
  viewed?: { has: (path: string) => boolean }
}

/** What the filter asks for, split by where it is looked up */
export const parseTagFilter = (filter: TagFilter) => {
  const custom: string[] = []
  const prompt: string[] = []
  for (const v of filter.values) {
    if (v.startsWith(CUSTOM_TAG_PREFIX)) {
      custom.push(v.slice(CUSTOM_TAG_PREFIX.length))
    } else {
      const tag = normalizePromptTag(v)
      if (tag) prompt.push(tag)
    }
  }
  return { custom, prompt }
}

/**
 * Whole-word match against one image's prompt tags: "cap" hits "cap", "baseball cap" and
 * "visor cap", but not "capital". A query of several words ("baseball cap") must appear as
 * consecutive words. Words are separated by spaces (normalizePromptTag turns "_" into one).
 */
export const makePromptTagMatcher = (query: string) => {
  const escaped = query.split(' ').map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(' ')
  const re = new RegExp(`(^| )${escaped}( |$)`)
  return (tags: Set<string>) => {
    if (tags.has(query)) return true
    for (const tag of tags) {
      if (re.test(tag)) return true
    }
    return false
  }
}

/**
 * 按标签过滤当前视图。文件夹始终保留（方便继续往下走）；标签还没加载到的文件先不显示，
 * 加载完会自动出现。`keepPath`：全屏预览正停在的那张图，即使刚把它的标签去掉也先留着，
 * 否则预览会跳到别的图上，等切到下一张再消失。
 */
export const applyTagFilter = (
  files: FileNodeInfo[],
  filter: TagFilter | undefined,
  sources: TagFilterSources,
  keepPath?: string
) => {
  if (!filter || !isTagFilterActive(filter)) return files
  const want = parseTagFilter(filter)
  const total = want.custom.length + want.prompt.length
  const viewed = filter.unreadOnly ? sources.viewed : undefined
  if (!total && !viewed) return files
  const promptMatchers = want.prompt.map(makePromptTagMatcher)
  return files.filter((file) => {
    if (file.type === 'dir') return true
    if (keepPath && file.fullpath === keepPath) return true
    if (viewed?.has(file.fullpath)) return false
    if (!total) return true
    const customTags = want.custom.length ? sources.custom.get(file.fullpath) : undefined
    const promptTags = want.prompt.length ? sources.prompt.get(file.fullpath) : undefined
    let hits = 0
    if (customTags?.length) {
      const has = new Set(customTags.map((v) => String(v.id)))
      hits += want.custom.filter((id) => has.has(id)).length
    }
    if (promptTags?.size) {
      hits += promptMatchers.filter((match) => match(promptTags)).length
    }
    return filter.mode === 'or' ? hits > 0 : hits === total
  })
}
