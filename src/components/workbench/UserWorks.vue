<!-- 个人记录：以人为索引，列出某人翻译过或校对过的全部文件（含已完成和已存档）。 -->
<template>
  <div class="workbench">
    <push-header title="个人记录" />
    <div v-if="!store.octokitWrapper?.userMeta" class="hint">
      请先登录 GitHub。
    </div>
    <template v-else>
      <div class="toolbar">
        <n-button size="small" :loading="loading" @click="refresh">
          刷新
        </n-button>
        <n-select
          :value="who"
          class="who-select"
          size="small"
          filterable
          aria-label="选择成员"
          placeholder="选择成员"
          :options="userOptions"
          @update:value="pick"
        />
        <span v-if="who" class="summary">
          已完成：翻译 {{ mine?.tr || 0 }} · 校对 {{ mine?.pr || 0 }} · 共
          {{ myDocs.length }} 篇（含进行中）
        </span>
      </div>
      <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>

      <section v-if="docs.length" class="stats" aria-label="数据分析">
        <div class="tiles">
          <div v-for="t in tiles" :key="t.label" class="tile">
            <span class="tile-value">{{ t.value }}</span>
            <span class="tile-label">{{ t.label }}</span>
          </div>
        </div>

        <h4 v-if="ranking.length" class="chart-title">各成员完成量</h4>
        <p v-if="ranking.length" class="legend">
          <span class="key"><i class="swatch tr" />翻译</span>
          <span class="key"><i class="swatch pr" />校对</span>
        </p>
        <div class="bars">
          <!-- display:contents 让三个格子直接落进外层网格，各行才对得齐 -->
          <div v-for="row in ranking" :key="row.id" class="bar-row">
            <button
              class="bar-label"
              :class="{ active: row.id === who }"
              :title="`只看 ${row.id}`"
              @click="pick(row.id === who ? '' : row.id)"
            >
              {{ row.id }}
            </button>
            <span class="bar-track">
              <i
                v-if="row.tr"
                class="seg tr"
                :style="{ width: `${(row.tr / barMax) * 100}%` }"
              />
              <i
                v-if="row.pr"
                class="seg pr"
                :style="{ width: `${(row.pr / barMax) * 100}%` }"
              />
            </span>
            <span class="bar-value">{{ row.tr }} / {{ row.pr }}</span>
          </div>
        </div>
      </section>
      <doc-filters
        v-if="who"
        v-slot="{ rows: filteredRows }"
        :docs="myDocs"
        :archived-numbers="archived"
      >
        <div v-for="d in filteredRows" :key="d.number" class="row">
          <span class="time">{{ formatGmt8(d.sourceCommitTime || '') }}</span>
          <!-- 存档标签放进标题格：条件单元格会让后面整列错位 -->
          <span class="title">
            {{ d.title }}
            <n-tag
              v-if="archived.has(d.number)"
              size="small"
              type="warning"
              :bordered="false"
            >
              已存档
            </n-tag>
          </span>
          <span class="roles">
            <n-tag
              v-for="key in rolesOf(d)"
              :key="key"
              size="small"
              :type="d[key].state === '完成' ? 'success' : 'info'"
              :bordered="false"
            >
              {{ TRACK_LABEL[key] }} · {{ d[key].state }}
            </n-tag>
          </span>
          <n-button size="tiny" @click="open(d)">打开</n-button>
        </div>
        <n-empty v-if="!filteredRows.length" description="没有符合条件的文件" />
      </doc-filters>
      <n-empty
        v-else-if="!loading"
        description="选择一位成员查看其做过的文件"
      />
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { NAlert, NButton, NEmpty, NSelect, NTag } from 'naive-ui'
import PushHeader from '../translate/push/PushHeader.vue'
import DocFilters from './DocFilters.vue'
import { store } from '../../store'
import { displayUser, loadUsers } from '../../helper/users'
import {
  TRACK_LABEL,
  WORK_OWNER,
  WORK_REPO,
  docFromIssue,
  editorUrlForPath,
  fillDocSourceCommitTimes,
  formatGmt8,
  isArchivedIssue,
  type DocTask,
  type TrackKey,
} from '../../helper/workflow'

const route = useRoute()
const router = useRouter()
const loading = ref(false)
const error = ref('')
const docs = ref<DocTask[]>([])
const archived = ref<Set<number>>(new Set())

// 选中的成员存在 ?u=，刷新和分享链接都能回到同一个人
const who = computed(() => String(route.query.u || ''))

// 轨道上的 GitHub login / qq-号 统一折算成个人 ID，两端算同一个人
function ownerId(user: string) {
  return user ? displayUser(user) : ''
}

function rolesOf(d: DocTask): TrackKey[] {
  return (['tr', 'pr'] as TrackKey[]).filter(
    (key) => ownerId(d[key].user) === who.value
  )
}

const userOptions = computed(() =>
  members.value.map((r) => ({
    label: `${r.id}（完成 ${r.tr + r.pr}）`,
    value: r.id,
  }))
)

const myDocs = computed(() =>
  who.value ? docs.value.filter((d) => rolesOf(d).length) : []
)
// 工具栏汇总跟排行榜一致，都只数已完成；下面的文件列表仍然含进行中
const mine = computed(() => members.value.find((r) => r.id === who.value))

// 认领后即可从成员列表找到，只有完成的工序计入排行榜。
const members = computed(() => {
  const counts = new Map<string, { tr: number; pr: number }>()
  for (const d of docs.value)
    for (const key of ['tr', 'pr'] as TrackKey[]) {
      const id = ownerId(d[key].user)
      if (!id) continue
      const row = counts.get(id) || { tr: 0, pr: 0 }
      if (d[key].state === '完成') row[key] += 1
      counts.set(id, row)
    }
  return [...counts]
    .map(([id, row]) => ({ id, ...row }))
    .sort((a, b) => b.tr + b.pr - (a.tr + a.pr) || a.id.localeCompare(b.id))
})
const ranking = computed(() => members.value.filter((r) => r.tr + r.pr > 0))
// 所有条共用同一刻度，长度之间才可比
const barMax = computed(() =>
  Math.max(1, ...ranking.value.map((r) => r.tr + r.pr))
)

const tiles = computed(() => {
  const claimed = docs.value.filter((d) => d.tr.user || d.pr.user).length
  return [
    { label: '文件总数', value: docs.value.length },
    {
      label: '已翻译',
      value: docs.value.filter((d) => d.tr.state === '完成').length,
    },
    {
      label: '已校对',
      value: docs.value.filter((d) => d.pr.state === '完成').length,
    },
    { label: '有人认领', value: claimed },
    { label: '参与成员', value: members.value.length },
  ]
})

function pick(id: string) {
  router.replace({
    query: { ...route.query, u: id || undefined, d: undefined },
  })
}

function open(d: DocTask) {
  // 同时认领两轨时先翻译，翻译完成再校对。提前认领校对只能查看机翻稿。
  const roles = rolesOf(d)
  const role = d.tr.state === '完成' && roles.includes('pr') ? 'pr' : roles[0]
  const path =
    role === 'pr' && d.pr.state === '完成'
      ? d.proofreadPath
      : d.tr.state === '完成'
      ? d.translatedPath
      : d.aiPath
  if (!path) {
    alert('该文件缺少路径标记')
    return
  }
  router.push(editorUrlForPath(path, d.number, role))
}

let refreshSeq = 0
async function refresh() {
  const wrapper = store.octokitWrapper
  if (!wrapper?.userMeta || loading.value) return
  const seq = ++refreshSeq
  loading.value = true
  error.value = ''
  try {
    const [, issues] = await Promise.all([
      loadUsers(wrapper),
      wrapper.listIssues(WORK_OWNER, WORK_REPO, { state: 'all' }),
    ])
    if (seq !== refreshSeq) return
    const list = (issues as any[]).filter((i) => !i.pull_request)
    archived.value = new Set(
      list.filter(isArchivedIssue).map((i) => i.number as number)
    )
    const times = new Map(docs.value.map((d) => [d.title, d.sourceCommitTime]))
    docs.value = list.map((i) => ({
      ...docFromIssue(i),
      sourceCommitTime: times.get(i.title) || undefined,
    }))
  } catch (e: any) {
    if (seq === refreshSeq) error.value = `加载失败：${e?.message || e}`
  } finally {
    if (seq === refreshSeq) loading.value = false
  }
}

// 即使刷新前后条数相同，也要为新文件补时间。切换成员或刷新时丢弃旧请求。
watch([myDocs, loading], async ([rows, busy], _, onCleanup) => {
  const wrapper = store.octokitWrapper
  if (!wrapper?.userMeta || busy) return
  const pending = rows.filter((d) => d.sourceCommitTime === undefined)
  if (!pending.length) return
  let stale = false
  onCleanup(() => { stale = true })
  try {
    const filled = await fillDocSourceCommitTimes(wrapper, pending)
    if (stale) return
    const times = new Map(filled.map((d) => [d.number, d.sourceCommitTime]))
    for (const d of pending) d.sourceCommitTime = times.get(d.number)
  } catch (e: any) {
    if (!stale) error.value = `入库时间加载失败：${e?.message || e}`
  }
})

watch(
  [() => store.octokitWrapper, () => store.octokitWrapper?.userMeta?.username],
  () => {
    refreshSeq++
    loading.value = false
    docs.value = []
    archived.value.clear()
    refresh()
  },
  { immediate: true }
)
onActivated(() => {
  if (store.octokitWrapper?.userMeta && !docs.value.length) refresh()
})
</script>

<script lang="ts">
export default {
  name: 'UserWorksPanel',
}
</script>

<style scoped>
.workbench {
  width: min(1170px, 100%);
  max-width: 1170px;
  margin: 0 auto;
  text-align: left;
}
.hint,
.summary {
  color: #64748b;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0;
}
.who-select {
  width: 220px;
}
.summary {
  font-size: 12px;
  white-space: nowrap;
}
/* 两条序列的颜色取自校验过的分类色板（明暗两模式六项检查全通过） */
.stats {
  --series-tr: #2a78d6;
  --series-pr: #008300;
  margin: 14px 0 18px;
  padding: 14px 16px;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.82);
}
.tiles {
  display: flex;
  flex-wrap: wrap;
  gap: 22px;
}
.tile {
  display: flex;
  flex-direction: column;
}
.tile-value {
  font-size: 22px;
  font-weight: 600;
  line-height: 1.2;
}
.tile-label {
  color: #64748b;
  font-size: 12px;
}
.chart-title {
  margin: 16px 0 6px;
  font-size: 13px;
  font-weight: 600;
}
.legend {
  display: flex;
  gap: 14px;
  margin: 0 0 8px;
  color: #64748b;
  font-size: 12px;
}
.key {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.swatch {
  width: 10px;
  height: 10px;
  border-radius: 2px;
}
.swatch.tr,
.seg.tr {
  background: var(--series-tr);
}
.swatch.pr,
.seg.pr {
  background: var(--series-pr);
}
.bars {
  display: grid;
  /* 名字列按最长的个人 ID 留宽，超出省略并靠 title 提示 */
  grid-template-columns: 136px minmax(0, 1fr) 62px;
  gap: 6px 10px;
  align-items: center;
}
.bar-row {
  display: contents;
}
.bar-label,
.bar-value {
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}
/* 条名可点，直接筛出这个人的文件 */
.bar-label {
  overflow: hidden;
  text-overflow: ellipsis;
  padding: 0;
  border: 0;
  background: none;
  text-align: left;
  cursor: pointer;
}
.bar-label:hover,
.bar-label.active {
  color: #0f172a;
  font-weight: 600;
}
.bar-value {
  text-align: right;
  font-variant-numeric: tabular-nums;
}
.bar-track {
  display: flex;
  height: 10px;
}
/* 段之间留 2px 表面色缝隙，相邻色块不糊在一起 */
.seg {
  height: 100%;
  border-radius: 2px;
}
.seg + .seg {
  margin-left: 2px;
}

.row {
  display: grid;
  grid-template-columns: 112px minmax(0, 1fr) 240px 64px;
  gap: 10px;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #e2e8f0;
}
.time {
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}
.title {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
  font-weight: 600;
}
.roles {
  display: flex;
  justify-content: center;
  gap: 6px;
}

@media (max-width: 720px) {
  .row {
    grid-template-columns: auto 1fr;
    gap: 8px;
    padding: 12px;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.82);
    margin-bottom: 10px;
  }
  .time,
  .title,
  .roles {
    grid-column: 1 / -1;
  }
  .title {
    white-space: normal;
  }
  .who-select {
    flex: 1 1 auto;
    width: auto;
  }
}
</style>
