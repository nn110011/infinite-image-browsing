import { defineStore } from 'pinia'
import { shallowRef, triggerRef } from 'vue'
import { debounce } from 'lodash-es'

/**
 * Remembers which files were opened once (fullscreen preview, TikTok view,
 * video/audio modal) so the grid can mark them as viewed.
 *
 * Kept in localStorage per browser, keyed by fullpath. Oldest entries are
 * dropped past MAX_ENTRIES so the storage stays bounded. Other tabs pick up
 * changes through the `storage` event.
 */
const STORAGE_KEY = 'iib://viewedFiles'
const MAX_ENTRIES = 50000

const load = (): Map<string, number> => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return new Map()
    const obj = JSON.parse(raw) as Record<string, number>
    return new Map(Object.entries(obj))
  } catch (error) {
    console.error(error)
    return new Map()
  }
}

export const useViewedStore = defineStore('useViewedStore', () => {
  // path -> time first viewed. shallowRef + triggerRef: a deep reactive Map of
  // tens of thousands of entries is needless overhead.
  const viewed = shallowRef(load())

  const save = debounce(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(viewed.value)))
    } catch (error) {
      console.error(error)
    }
  }, 500)

  const isViewed = (path?: string) => !!path && viewed.value.has(path)

  const markViewed = (path?: string) => {
    if (!path || viewed.value.has(path)) return
    const map = viewed.value
    map.set(path, Date.now())
    if (map.size > MAX_ENTRIES) {
      // Map keeps insertion order: the first keys are the oldest
      const it = map.keys()
      for (let n = map.size - MAX_ENTRIES; n > 0; n--) {
        map.delete(it.next().value as string)
      }
    }
    triggerRef(viewed)
    save()
  }

  const unmarkViewed = (paths: string[]) => {
    let changed = false
    for (const p of paths) {
      changed = viewed.value.delete(p) || changed
    }
    if (!changed) return
    triggerRef(viewed)
    save()
  }

  const clearViewed = () => {
    viewed.value = new Map()
    save.cancel()
    localStorage.removeItem(STORAGE_KEY)
  }

  window.addEventListener('storage', (e) => {
    if (e.key !== STORAGE_KEY && e.key !== null) return
    viewed.value = load()
  })

  return { viewed, isViewed, markViewed, unmarkViewed, clearViewed }
})
