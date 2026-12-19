import assert from 'node:assert/strict'
import {
  docStatus,
  groupDocsByDate,
  matchesDocFilters,
  storyKind,
} from '../src/helper/document-filter.ts'
import {
  canClaim,
  useDocumentPage,
} from '../src/components/workbench/useDocumentPage.ts'

const doc = (title, tr = '待认领', pr = '待认领') => ({
  number: 1,
  title,
  tr: { user: '', state: tr },
  pr: { user: '', state: pr },
})

assert.equal(storyKind('adv_cidol-hume-3-018_03'), 'cidol')
assert.equal(storyKind('adv_misc_001'), 'other')
assert.equal(docStatus(doc('adv_dear_x', '完成', '进行中')), '校对中')
assert.equal(docStatus(doc('adv_event_x'), true), '已存档')
assert.equal(
  matchesDocFilters(doc('ADV_CSPRT_001'), 'csprt', '待翻译', 'sprt'),
  true
)

const first = {
  ...doc('adv_cidol_1'),
  sourceCommitTime: '2026-12-19T16:01:00Z',
}
const second = {
  ...doc('adv_event_2', '完成'),
  number: 2,
  sourceCommitTime: first.sourceCommitTime,
}
const third = {
  ...doc('adv_cidol_3', '待认领', '进行中'),
  number: 3,
  sourceCommitTime: first.sourceCommitTime,
}
const unavailable = {
  ...doc('adv_event_4', '进行中', '进行中'),
  number: 4,
  sourceCommitTime: first.sourceCommitTime,
}
const older = {
  ...doc('adv_dear_5', '完成'),
  number: 5,
  sourceCommitTime: '2026-12-19T15:59:00Z',
}
const undated = { ...doc('adv_dear_6'), number: 6 }
const groups = groupDocsByDate([
  older,
  first,
  second,
  unavailable,
  third,
  undated,
])
assert.deepEqual(
  groups.map(([key]) => key),
  ['2026-12-20', '2026-12-19', '']
)
const ids = (items) => items.map((d) => d.number)
const requested = []
const page = useDocumentPage(
  async (items) => {
    requested.push(ids(items))
    return items.map((d) => ({ ...d, trCsvTime: 'done', prCsvTime: '' }))
  },
  (d) => canClaim(d, 'tr') || canClaim(d, 'pr')
)
const claims = (key) => ids(page.picked.value.filter((d) => canClaim(d, key)))
await page.onPage(groups[0][1])
assert.deepEqual(requested, [[2]])
page.toggle(older.number, true)
page.toggle(unavailable.number, true)
assert.equal(page.selected.value.size, 0)
page.toggleAll(true)
assert.equal(page.allSelected.value, true)
assert.deepEqual(claims('tr'), [1, 3])
assert.deepEqual(claims('pr'), [1, 2])
assert.equal(
  canClaim({ ...first, tr: { ...first.tr, user: 'taken' } }, 'tr'),
  false
)
page.toggle(1, false)
assert.equal(page.someSelected.value, true)
assert.equal(page.allSelected.value, false)
await page.onPage(
  groups[0][1].filter((d) => matchesDocFilters(d, 'event', 'all', ''))
)
assert.deepEqual([...page.selected.value], [2])
assert.deepEqual(claims('tr'), [])
assert.deepEqual(claims('pr'), [2])
await page.onPage(groups[1][1])
assert.equal(page.selected.value.size, 0)
assert.deepEqual(requested, [[2], [5]])
page.toggleAll(true)
const submitted = page.picked.value
await page.onPage(groups[0][1])
assert.deepEqual(ids(submitted), [5])
assert.deepEqual(ids(page.picked.value), [])
assert.deepEqual(requested, [[2], [5]])
page.toggleAll(true)
await page.onPage([])
assert.equal(page.selected.value.size, 0)
assert.equal(page.someSelected.value, false)
assert.equal(page.allSelected.value, false)

// Completion timestamps may arrive after selection, filtering, or a refresh.
const pending = []
const history = useDocumentPage(
  () => new Promise((resolve) => pending.push(resolve))
)
const oldRow = { ...doc('story', '完成', '完成') }
const newerRow = { ...oldRow, updatedAt: 'newer' }
const oldLoad = history.onPage([oldRow])
history.toggleAll(true)
await history.onPage([oldRow])
assert.equal(pending.length, 1)
const newLoad = history.onPage([newerRow])
pending[1]([{ ...newerRow, trCsvTime: 'new' }])
await newLoad
pending[0]([{ ...oldRow, trCsvTime: 'old' }])
await oldLoad
assert.equal(history.picked.value[0], newerRow)
assert.equal(newerRow.trCsvTime, 'new')
history.toggleAll(false)
assert.equal(history.picked.value.length, 0)
console.log(
  'Document checks passed: filtered page selection, track counts and asynchronous timestamps.'
)
