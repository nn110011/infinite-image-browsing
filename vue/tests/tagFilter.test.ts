import assert from 'node:assert/strict'
import { test } from 'node:test'
import { applyTagFilter, isTagFilterActive, customTagValue } from '../src/page/fileTransfer/tagFilter'
import { extractPromptTags, extractPositivePrompt, normalizePromptTag } from '../src/util/promptTags'

const file = (name: string) => ({ name, fullpath: `/d/${name}`, type: 'file' }) as any
const dir = (name: string) => ({ name, fullpath: `/d/${name}`, type: 'dir' }) as any
const files = [dir('sub'), file('a.png'), file('b.png'), file('c.png'), file('d.png')]
const sources = {
  custom: new Map<string, { id: string | number }[]>([
    ['/d/a.png', [{ id: 1 }]],
    ['/d/b.png', [{ id: 1 }, { id: 2 }]],
    ['/d/c.png', [{ id: 2 }]],
    ['/d/d.png', []]
  ]),
  prompt: new Map<string, Set<string>>([
    ['/d/a.png', new Set(['1girl', 'running'])],
    ['/d/b.png', new Set(['1girl', 'sitting'])],
    ['/d/c.png', new Set(['running', 'blue sky'])],
    ['/d/d.png', new Set()]
  ])
}
const names = (list: any[]) => list.map(v => v.name)
const c = customTagValue

test('off when nothing is selected', () => {
  assert.equal(isTagFilterActive({ values: [], mode: 'and' }), false)
  assert.equal(applyTagFilter(files, { values: [], mode: 'and' }, sources), files)
})

test('custom tag: keeps folders and files with the tag', () => {
  assert.deepEqual(names(applyTagFilter(files, { values: [c(1)], mode: 'and' }, sources)), ['sub', 'a.png', 'b.png'])
})

test('custom tag: all / any', () => {
  assert.deepEqual(names(applyTagFilter(files, { values: [c(1), c(2)], mode: 'and' }, sources)), ['sub', 'b.png'])
  assert.deepEqual(names(applyTagFilter(files, { values: [c(1), c(2)], mode: 'or' }, sources)), ['sub', 'a.png', 'b.png', 'c.png'])
})

test('prompt tag: typed text is normalized', () => {
  assert.deepEqual(names(applyTagFilter(files, { values: ['running'], mode: 'and' }, sources)), ['sub', 'a.png', 'c.png'])
  assert.deepEqual(names(applyTagFilter(files, { values: [' Blue_Sky '], mode: 'and' }, sources)), ['sub', 'c.png'])
})

test('prompt and custom tags together', () => {
  assert.deepEqual(names(applyTagFilter(files, { values: ['running', c(1)], mode: 'and' }, sources)), ['sub', 'a.png'])
  assert.deepEqual(names(applyTagFilter(files, { values: ['sitting', c(2)], mode: 'or' }, sources)), ['sub', 'b.png', 'c.png'])
})

test('files whose tags are not loaded yet are hidden', () => {
  const more = [...files, file('e.png')]
  assert.deepEqual(names(applyTagFilter(more, { values: [c(1)], mode: 'or' }, sources)), ['sub', 'a.png', 'b.png'])
  assert.deepEqual(names(applyTagFilter(more, { values: ['running'], mode: 'or' }, sources)), ['sub', 'a.png', 'c.png'])
})

test('the previewed file stays even when it no longer matches', () => {
  assert.deepEqual(names(applyTagFilter(files, { values: [c(1)], mode: 'and' }, sources, '/d/d.png')), ['sub', 'a.png', 'b.png', 'd.png'])
})

test('positive prompt stops at the negative prompt / Steps line', () => {
  assert.equal(extractPositivePrompt('a, b\nc\nNegative prompt: x\nSteps: 20'), 'a, b\nc')
  assert.equal(extractPositivePrompt('a, b\nSteps: 20, Seed: 1'), 'a, b')
  assert.equal(extractPositivePrompt('a\nTemplate: t\nb\nNegative prompt: x'), 'a\nb')
})

test('prompt tags: weights, brackets, loras, BREAK, underscores', () => {
  assert.equal(normalizePromptTag('(running:1.2)'), 'running')
  assert.equal(normalizePromptTag('[[Blue_Sky]]'), 'blue sky')
  assert.equal(normalizePromptTag('(muted color:1.2) muted palette'), 'muted color muted palette')
  assert.equal(normalizePromptTag('(a:1.1) (b:0.9)'), 'a b')
  assert.equal(normalizePromptTag(String.raw`nahida \(genshin impact\)`), 'nahida (genshin impact)')
  assert.deepEqual(
    extractPromptTags('1girl, (running:1.3), <lora:foo:0.8> blue_sky BREAK outdoors,\nsmile\nNegative prompt: bad hands\nSteps: 20'),
    ['1girl', 'running', 'blue sky', 'outdoors', 'smile']
  )
})

test('prompt tag: whole words inside a tag ("cap" hits "baseball cap", not "capital")', () => {
  const caps = [file('p1.png'), file('p2.png'), file('p3.png'), file('p4.png'), file('p5.png')]
  const prompt = new Map<string, Set<string>>([
    ['/d/p1.png', new Set(['1girl', 'baseball cap'])],
    ['/d/p2.png', new Set(['visor cap', 'smile'])],
    ['/d/p3.png', new Set(['capital', 'city'])],
    ['/d/p4.png', new Set(['cap'])],
    ['/d/p5.png', new Set(['caps', 'cap sleeves'])]
  ])
  const src = { custom: new Map(), prompt }
  assert.deepEqual(names(applyTagFilter(caps, { values: ['cap'], mode: 'and' }, src)), ['p1.png', 'p2.png', 'p4.png', 'p5.png'])
  assert.deepEqual(names(applyTagFilter(caps, { values: ['baseball_cap'], mode: 'and' }, src)), ['p1.png'])
  assert.deepEqual(names(applyTagFilter(caps, { values: ['capital'], mode: 'and' }, src)), ['p3.png'])
  assert.deepEqual(names(applyTagFilter(caps, { values: ['ball cap'], mode: 'and' }, src)), [])
  assert.deepEqual(names(applyTagFilter(caps, { values: ['cap', 'smile'], mode: 'and' }, src)), ['p2.png'])
})

test('prompt tag: regex characters in the query are literal', () => {
  const src = { custom: new Map(), prompt: new Map([['/d/a.png', new Set(['nahida (genshin impact)'])]]) }
  assert.deepEqual(names(applyTagFilter([file('a.png')], { values: [String.raw`nahida \(genshin impact\)`], mode: 'and' }, src)), ['a.png'])
  assert.deepEqual(names(applyTagFilter([file('a.png')], { values: ['(genshin impact)'], mode: 'and' }, src)), [])
})

test('unread only: hides viewed files, keeps folders and the previewed file', () => {
  const s = { ...sources, viewed: new Set(['/d/a.png', '/d/c.png']) }
  assert.equal(isTagFilterActive({ values: [], mode: 'and', unreadOnly: true }), true)
  assert.deepEqual(names(applyTagFilter(files, { values: [], mode: 'and', unreadOnly: true }, s)), ['sub', 'b.png', 'd.png'])
  assert.deepEqual(names(applyTagFilter(files, { values: [], mode: 'and', unreadOnly: true }, s, '/d/a.png')), ['sub', 'a.png', 'b.png', 'd.png'])
  assert.deepEqual(names(applyTagFilter(files, { values: [], mode: 'and', unreadOnly: false }, s)), names(files))
})

test('unread only: combined with tags', () => {
  const s = { ...sources, viewed: new Set(['/d/a.png']) }
  assert.deepEqual(names(applyTagFilter(files, { values: [c(1)], mode: 'and', unreadOnly: true }, s)), ['sub', 'b.png'])
})
