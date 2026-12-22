<template>
  <div class="workbench">
    <push-header title="已完成历史" />
    <div v-if="!store.octokitWrapper?.userMeta" class="hint">
      请先登录 GitHub。
    </div>
    <template v-else>
      <div class="toolbar">
        <n-button
          size="small"
          :loading="loading"
          :disabled="!!batching"
          @click="refresh"
          >刷新</n-button
        >
        <span v-if="batchProgress" class="sel-count" role="status">
          {{ batchProgress }}
        </span>
      </div>
      <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>
      <doc-filters v-slot="{ rows: filteredRows }" :docs="rows" @page="onPage">
        <div v-if="filteredRows.length" class="batchbar">
          <n-checkbox
            :checked="allSelected"
            :indeterminate="someSelected"
            :disabled="!!batching || loading"
            @update:checked="toggleAll"
          >
            全选本页
          </n-checkbox>
          <span class="sel-count">已选 {{ picked.length }}</span>
          <n-button
            size="small"
            :disabled="!picked.length || !!batching || loading"
            :loading="batching === 'csv'"
            @click="batchDownload('csv')"
          >
            批量下载CSV
          </n-button>
          <n-button
            size="small"
            :disabled="!picked.length || !!batching || loading"
            :loading="batching === 'txt'"
            @click="batchDownload('txt')"
          >
            批量下载TXT
          </n-button>
          <n-button
            v-if="picked.length"
            size="small"
            quaternary
            :disabled="!!batching"
            @click="toggleAll(false)"
          >
            清空
          </n-button>
          <span v-if="picked.length > 1" class="sel-count">
            多个文件打包为一个 ZIP
          </span>
        </div>
        <div v-for="d in filteredRows" :key="d.number" class="row">
          <n-checkbox
            class="rowcheck"
            :checked="selected.has(d.number)"
            :disabled="!!batching || loading"
            @update:checked="(v: boolean) => toggle(d.number, v)"
          />
          <span class="source-time">{{
            formatGmt8(d.sourceCommitTime || '')
          }}</span>
          <span class="title">{{ d.title }}</span>
          <span class="user"
            >翻译：{{ displayUser(d.tr.user)
            }}<template v-if="d.trCsvTime">
              · {{ formatGmt8(d.trCsvTime) }}</template
            ></span
          >
          <span class="user"
            >校对：{{ displayUser(d.pr.user)
            }}<template v-if="d.prCsvTime">
              · {{ formatGmt8(d.prCsvTime) }}</template
            ></span
          >
          <n-button size="tiny" @click="downloadOne(d, 'csv')">下载CSV</n-button>
          <n-button size="tiny" @click="downloadOne(d, 'txt')"
            >下载TXT</n-button
          >
          <n-button size="tiny" @click="openEditor(d, 'tr')">重新翻译</n-button>
          <n-button size="tiny" @click="openEditor(d, 'pr')">
            重新校对
          </n-button>
        </div>
        <n-empty
          v-if="!loading && !filteredRows.length"
          :description="
            rows.length ? '没有符合筛选条件的文件' : '暂无已完成文件'
          "
        />
      </doc-filters>
    </template>
  </div>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRouter } from 'vue-router'
import { NButton, NCheckbox, NEmpty, NAlert } from 'naive-ui'
import FileSaver from 'file-saver'
import PushHeader from '../translate/push/PushHeader.vue'
import DocFilters from './DocFilters.vue'
import { useDocumentPage, useDocumentRefresh } from './useDocumentPage'
import { store } from '../../store'
import { extractInfoFromCsvText } from '../../helper/csv'
import { mapConcurrent } from '../../helper/concurrent'
import { zipTextFiles, type TextDownload } from '../../helper/download-zip'
import { displayUser, loadUsers } from '../../helper/users'
import {
  WORK_OWNER,
  WORK_REPO,
  buildChineseTxt,
  docFromIssue,
  editorUrlForPath,
  fetchNameDict,
  fetchRawTxt,
  fillDocSourceCommitTimes,
  fillDocStageCommitTimes,
  formatGmt8,
  isArchivedIssue,
  readWorkFile,
  type DocTask,
  type TrackKey,
} from '../../helper/workflow'

const router = useRouter()
const loading = ref(false)
const error = ref('')
const rows = ref<DocTask[]>([])
type DownloadKind = 'csv' | 'txt'
const batching = ref<DownloadKind | null>(null)
const batchProgress = ref('')
const {
  selected,
  picked,
  allSelected,
  someSelected,
  toggle,
  toggleAll,
  onPage,
} = useDocumentPage((page) =>
  active.value
    ? fillDocStageCommitTimes(store.octokitWrapper, page)
    : Promise.resolve([])
)

// 重新修改：打开已完成阶段文件；再次完成会把对应作者更新为当前用户。
function openEditor(d: DocTask, role: TrackKey) {
  const path = role === 'tr' ? d.translatedPath : d.proofreadPath
  if (!path) {
    alert('该文件缺少路径标记')
    return
  }
  router.push(editorUrlForPath(path, d.number, role))
}

async function refresh() {
  const wrapper = store.octokitWrapper
  if (!wrapper?.userMeta || loading.value) return
  loading.value = true
  error.value = ''
  try {
    const [, issues] = await Promise.all([
      loadUsers(wrapper),
      wrapper.listIssues(WORK_OWNER, WORK_REPO, {
        state: 'closed',
      }),
    ])
    const loaded = (issues as any[])
      .filter((i) => !i.pull_request && !isArchivedIssue(i))
      .map(docFromIssue)
    // 完成时间不在这里查：等 DocFilters 报出当前页再按页补，见 onPage
    const grouped = await fillDocSourceCommitTimes(wrapper, loaded)
    if (wrapper !== store.octokitWrapper) return
    rows.value = grouped
  } catch (e: any) {
    if (wrapper === store.octokitWrapper)
      error.value = `加载失败：${e?.message || e}`
  } finally {
    if (wrapper === store.octokitWrapper) loading.value = false
  }
}

// CSV 直接读工作仓库 API，避免 raw 缓存旧稿。同批 TXT 共用一次人名字典请求。
async function downloadFile(
  wrapper: NonNullable<typeof store.octokitWrapper>,
  d: DocTask,
  dictRequest?: ReturnType<typeof fetchNameDict>
): Promise<TextDownload> {
  const csv = readWorkFile(wrapper, d.proofreadPath)
  if (!dictRequest) {
    const text = await csv
    if (text === null) throw new Error('无法读取校对 CSV')
    return { name: `${d.title}_校对.csv`, text }
  }
  const [rawTxt, csvText, dict] = await Promise.all([
    fetchRawTxt(d.title),
    csv,
    dictRequest,
  ])
  if (rawTxt === null || csvText === null)
    throw new Error('无法读取原始 TXT 或校对 CSV')
  const { data } = extractInfoFromCsvText(csvText)
  return { name: `${d.title}.txt`, text: buildChineseTxt(rawTxt, data, dict) }
}

function saveDownload(file: TextDownload, kind: DownloadKind) {
  const type = kind === 'csv' ? 'text/csv' : 'text/plain'
  FileSaver.saveAs(
    new Blob([file.text], { type: type + ';charset=utf-8' }),
    file.name
  )
}

async function downloadOne(d: DocTask, kind: DownloadKind) {
  const wrapper = store.octokitWrapper
  if (!wrapper) return
  try {
    const file = await downloadFile(
      wrapper,
      d,
      kind === 'txt' ? fetchNameDict() : undefined
    )
    if (wrapper === store.octokitWrapper) saveDownload(file, kind)
  } catch (e: any) {
    if (wrapper === store.octokitWrapper) alert(`下载失败：${e?.message || e}`)
  }
}

// 并发准备、按页面顺序打包，只触发一次浏览器下载，避免多文件下载被拦截。
async function batchDownload(kind: DownloadKind) {
  const wrapper = store.octokitWrapper
  const account = wrapper?.userMeta?.username
  const targets = picked.value
  if (!wrapper || !account || !targets.length || batching.value || loading.value)
    return
  const isCurrent = () =>
    wrapper === store.octokitWrapper && wrapper.userMeta?.username === account
  batching.value = kind
  batchProgress.value = `正在准备 0 / ${targets.length}`
  try {
    const dict = kind === 'txt' ? fetchNameDict() : undefined
    const fails = new Map<number, string>()
    let count = 0
    const results = await mapConcurrent(targets, 5, async (d) => {
      if (!isCurrent()) return null
      try {
        return await downloadFile(wrapper, d, dict)
      } catch (e: any) {
        fails.set(d.number, `${d.title}：${e?.message || e}`)
        return null
      } finally {
        if (isCurrent())
          batchProgress.value = `正在准备 ${++count} / ${targets.length}`
      }
    })
    if (!isCurrent()) return
    const files = results.filter((f): f is TextDownload => f !== null)
    if (targets.length === 1 && files.length) saveDownload(files[0], kind)
    else if (files.length)
      FileSaver.saveAs(
        zipTextFiles(files),
        `已完成_${kind.toUpperCase()}_${files.length}篇.zip`
      )
    if (fails.size) {
      selected.value = new Set([...selected.value].filter((n) => fails.has(n)))
      alert(
        `成功准备 ${files.length} 个，失败 ${fails.size} 个。可重新下载失败项。\n` +
          [...fails.values()].slice(0, 10).join('\n')
      )
    }
  } catch (e: any) {
    if (isCurrent()) alert(`批量下载失败：${e?.message || e}`)
  } finally {
    batching.value = null
    batchProgress.value = ''
  }
}

const active = useDocumentRefresh(
  () => store.octokitWrapper,
  () => {
    rows.value = []
    toggleAll(false)
    batchProgress.value = ''
    loading.value = false
  },
  refresh
)
</script>

<script lang="ts">
export default {
  name: 'HistoryPanel',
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
.user {
  color: #64748b;
}
.toolbar {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 10px 0;
}
.row {
  display: grid;
  grid-template-columns: 28px 112px minmax(196px, 1fr) 190px 190px repeat(4, 82px);
  gap: 10px;
  align-items: center;
  padding: 10px 0;
  border-bottom: 1px solid #e2e8f0;
}
.batchbar {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  padding: 8px 0;
  border-bottom: 1px solid #e2e8f0;
}
.sel-count {
  color: #64748b;
  font-size: 12px;
}
.rowcheck {
  justify-self: center;
}
.title {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-weight: 600;
}
.user {
  font-size: 12px;
  white-space: nowrap;
}
.row :deep(.n-button) {
  width: 82px;
  white-space: nowrap;
}
.source-time {
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .row {
    grid-template-columns: 1fr 1fr;
    gap: 8px;
    padding: 12px;
    border: 1px solid #e2e8f0;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.82);
    margin-bottom: 10px;
  }

  .rowcheck,
  .source-time,
  .title,
  .user {
    grid-column: 1 / -1;
  }
  .rowcheck {
    justify-self: start;
  }

  .title {
    white-space: normal;
  }

  .user {
    white-space: normal;
  }

  .row :deep(.n-button) {
    width: 100%;
    min-height: 36px;
  }
}
</style>
