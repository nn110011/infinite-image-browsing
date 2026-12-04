import { defineStore } from 'pinia'
import { shallowReactive } from 'vue'
import { getImageGenerationInfoBatch } from '@/api'
import { extractPromptTags } from '@/util/promptTags'

/**
 * Prompt tags per image path, read from the generation info on demand (the tag filter of
 * the folder view). The prompt of a file does not change, so entries are kept for the session.
 */
export const usePromptTagStore = defineStore('usePromptTagStore', () => {
  // shallow: the Sets themselves are never changed, only replaced
  const tagMap = shallowReactive(new Map<string, Set<string>>())
  const inflight = new Map<string, Promise<void>>()
  const CHUNK = 200

  /** Loads the prompt tags of the paths that are not loaded yet. A failed chunk is left out and retried next call. */
  const load = async (paths: string[]) => {
    const waits: Promise<void>[] = []
    const todo: string[] = []
    for (const path of new Set(paths)) {
      const running = inflight.get(path)
      if (running) waits.push(running)
      else if (!tagMap.has(path)) todo.push(path)
    }
    for (let i = 0; i < todo.length; i += CHUNK) {
      const chunk = todo.slice(i, i + CHUNK)
      const req = getImageGenerationInfoBatch(chunk).then((res: Record<string, string>) => {
        for (const path of chunk) {
          tagMap.set(path, new Set(extractPromptTags(res?.[path] ?? '')))
        }
      }).catch((e) => {
        console.error(e)
      }).finally(() => {
        chunk.forEach((p) => inflight.delete(p))
      })
      chunk.forEach((p) => inflight.set(p, req))
      // one chunk at a time: the server reads the files one by one
      await req
    }
    await Promise.all(waits)
  }

  return { tagMap, load }
})
