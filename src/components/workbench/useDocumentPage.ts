import {
  computed,
  onActivated,
  onDeactivated,
  onMounted,
  ref,
  shallowRef,
  watch,
} from 'vue'
import type { DocTask, TrackKey } from '../../helper/workflow'

export function canClaim(d: DocTask, key: TrackKey) {
  return d[key].state === '待认领' && !d[key].user
}

// The router keeps these views alive. Reload on return to pick up changes from
// other views, but don't refresh every hidden list when the account changes.
export function useDocumentRefresh(
  getAccount: () => { userMeta?: { username: string } | null } | null,
  reset: () => void,
  refresh: () => void
) {
  const active = ref(false)
  function activate() {
    if (active.value) return
    active.value = true
    if (getAccount()?.userMeta) refresh()
  }
  onMounted(activate)
  onActivated(activate)
  onDeactivated(() => {
    active.value = false
  })
  watch([getAccount, () => getAccount()?.userMeta?.username], () => {
    reset()
    if (active.value && getAccount()?.userMeta) refresh()
  })
  return active
}

// Both batch actions and their counts use the same visible, selectable rows.
export function useDocumentPage(
  loadTimes: (rows: DocTask[]) => Promise<DocTask[]>,
  canSelect: (d: DocTask) => boolean = () => true
) {
  const selectable = shallowRef<DocTask[]>([])
  const selected = ref(new Set<number>())
  const picked = computed(() =>
    selectable.value.filter((d) => selected.value.has(d.number))
  )
  const allSelected = computed(
    () =>
      !!picked.value.length && picked.value.length === selectable.value.length
  )
  const someSelected = computed(
    () => !!picked.value.length && !allSelected.value
  )

  function toggle(n: number, checked: boolean) {
    if (!checked) selected.value.delete(n)
    else if (selectable.value.some((d) => d.number === n)) selected.value.add(n)
  }

  function toggleAll(checked: boolean) {
    selected.value = new Set(
      checked ? selectable.value.map((d) => d.number) : []
    )
  }

  const loadingTimes = new WeakSet<DocTask>()
  async function onPage(rows: DocTask[]) {
    selectable.value = rows.filter(canSelect)
    if (picked.value.length !== selected.value.size) {
      selected.value = new Set(picked.value.map((d) => d.number))
    }

    const pending = rows.filter(
      (d) =>
        !loadingTimes.has(d) &&
        ((d.tr.state === '完成' && d.trCsvTime === undefined) ||
          (d.pr.state === '完成' && d.prCsvTime === undefined))
    )
    if (!pending.length) return
    pending.forEach((d) => loadingTimes.add(d))
    try {
      const filled = await loadTimes(pending)
      const times = new Map(filled.map((d) => [d.number, d]))
      // Only touch the row instances that requested the times. A refresh may
      // already have replaced them with newer issues bearing the same IDs.
      for (const d of pending) {
        const item = times.get(d.number)
        if (item) {
          d.trCsvTime = item.trCsvTime
          d.prCsvTime = item.prCsvTime
        }
      }
    } finally {
      pending.forEach((d) => loadingTimes.delete(d))
    }
  }

  return {
    selectable,
    selected,
    picked,
    allSelected,
    someSelected,
    toggle,
    toggleAll,
    onPage,
  }
}
