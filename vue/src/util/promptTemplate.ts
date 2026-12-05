// "Template" / "Negative Template" written by Dynamic Prompts, from the parameters line(s) (same rule as webui's re_param)
export const readTemplates = (paramsText: string) => {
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
