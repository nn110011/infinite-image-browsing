/**
 * Prompt tags: the comma / line separated words of an image's positive prompt
 * ("1girl, (running:1.2), blue_sky" → ["1girl", "running", "blue sky"]).
 * Pure functions, so they can be tested without the app.
 */

/** Lines that are part of the infotext but not of the positive prompt */
const SKIP_LINE_PREFIXES = ['Template: ', 'Negative Template: ']

/** The positive prompt of a webui infotext: everything before "Negative prompt:" or the "Steps:" line */
export const extractPositivePrompt = (raw: string) => {
  if (!raw) return ''
  const out: string[] = []
  for (const line of raw.split('\n')) {
    if (line.startsWith('Negative prompt:') || line.startsWith('Steps: ')) break
    if (SKIP_LINE_PREFIXES.some((p) => line.startsWith(p))) continue
    out.push(line)
  }
  return out.join('\n')
}

/**
 * One tag as the user would type it: weights and emphasis brackets removed,
 * "_" as space, lower case. Escaped brackets (`nahida \(genshin impact\)`) are kept.
 */
export const normalizePromptTag = (tag: string) => {
  let s = tag.replace(/\\\(/g, '\u0001').replace(/\\\)/g, '\u0002')
  s = s.replace(/:\s*-?\d+(\.\d+)?\s*(?=[)\]])/g, '') // (muted color:1.2) muted palette → weight inside the tag
  s = s.replace(/[()\[\]{}]/g, '')
  s = s.replace(/:\s*-?\d+(\.\d+)?\s*$/, '') // (word:1.2) → word
  s = s.replace(/\u0001/g, '(').replace(/\u0002/g, ')')
  return s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
}

/** The distinct prompt tags of an infotext, in prompt order */
export const extractPromptTags = (raw: string) => {
  const prompt = extractPositivePrompt(raw)
    .replace(/<[^<>]*>/g, ',') // <lora:name:0.8> and other extra networks
    .replace(/\bBREAK\b/g, ',')
  const tags = new Set<string>()
  for (const part of prompt.split(/[,\n]/)) {
    const tag = normalizePromptTag(part)
    if (tag) tags.add(tag)
  }
  return [...tags]
}
