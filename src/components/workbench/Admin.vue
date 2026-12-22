<template>
  <div class="admin">
    <push-header title="管理" />
    <div v-if="!store.octokitWrapper?.userMeta" class="hint">
      请先登录 GitHub。
    </div>
    <template v-else>
      <div v-if="canAdmin" class="toolbar">
        <n-button
          size="small"
          :loading="loading"
          :disabled="busy"
          @click="refresh"
          >刷新</n-button
        >
        <n-button
          size="small"
          type="primary"
          :disabled="busy"
          @click="showUsers = true"
        >
          用户管理
        </n-button>
      </div>

      <h3>我的个人ID</h3>
      <div class="profile">
        <span class="hint">GitHub ID：{{ me }}</span>
        <n-input
          v-model:value="myName"
          size="small"
          placeholder="个人ID"
          :disabled="busy"
        />
        <n-button
          size="small"
          type="primary"
          :loading="savingMe"
          :disabled="busy"
          @click="saveMe"
        >
          保存我的ID
        </n-button>
      </div>

      <n-alert v-if="!canAdmin" type="warning" :bordered="false">
        当前账号没有管理权限。
      </n-alert>
    </template>

    <template v-if="store.octokitWrapper?.userMeta && canAdmin">
      <n-alert v-if="error" type="error" :bordered="false">{{ error }}</n-alert>

      <h3>上传新文档</h3>
      <div class="upload">
        <input
          ref="uploadInput"
          type="file"
          accept=".csv"
          :disabled="busy"
          @change="onUploadFile"
        />
        <n-input
          v-model:value="uploadTitle"
          :disabled="busy"
          size="small"
          placeholder="剧情名，如 adv_cidol-hume-3-018_03"
        />
        <n-select
          v-model:value="uploadStage"
          :disabled="busy"
          size="small"
          :options="uploadStageOptions"
        />
        <n-button
          size="small"
          type="primary"
          :disabled="busy || !canUpload"
          :loading="uploading"
          @click="uploadDoc"
        >
          上传并开工单
        </n-button>
      </div>

      <h3>批量上传替换校对稿</h3>
      <div class="upload">
        <input
          ref="replaceInput"
          type="file"
          accept=".csv"
          hidden
          multiple
          @change="onReplaceFiles"
        />
        <n-button size="small" :disabled="busy" @click="replaceInput?.click()">
          选择文件
        </n-button>
        <n-button
          size="small"
          type="primary"
          :disabled="busy || !replaceMatched.length"
          :loading="running('replace')"
          @click="runAction('replace')"
        >
          替换 {{ replaceMatched.length }} 个校对稿
        </n-button>
        <n-button
          v-if="replaceFiles.length"
          size="small"
          :disabled="busy"
          @click="replaceFiles = []"
        >
          清空文件
        </n-button>
      </div>
      <p v-if="replaceFiles.length" class="replace-preview">
        <span class="ok">匹配 {{ replaceMatched.length }} 个</span>
        <span v-if="replaceUnmatched.length" class="warn">
          · 未匹配或重名 {{ replaceUnmatched.length }}：{{
            replaceUnmatched.join('、')
          }}</span
        >
        <span class="tip"
          >· 按文件名匹配现有工单（去掉 <code>_校对</code> 与
          <code>.csv</code>）。变更的旧稿转备份，版本、记录与校对 TXT
          一起提交。</span
        >
      </p>

      <n-modal
        v-model:show="showUsers"
        preset="card"
        title="用户管理"
        style="width: min(1000px, calc(100vw - 32px))"
      >
        <n-alert
          v-if="userError"
          type="error"
          :bordered="false"
          class="user-rule"
        >
          {{ userError }}
        </n-alert>
        <n-alert type="info" :bordered="false" class="user-rule">
          每名用户必须填写唯一的个人 ID；GitHub ID 与 QQ 号至少填写一项。
        </n-alert>
        <div class="table-scroll">
          <table class="grid users">
            <thead>
              <tr>
                <th>个人 ID（必填）</th>
                <th>GitHub ID（可选）</th>
                <th>QQ 号（可选）</th>
                <th>权限</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="(u, i) in userRows" :key="i">
                <td>
                  <n-input
                    v-model:value="u.id"
                    size="small"
                    aria-label="个人 ID"
                    placeholder="必填"
                  />
                </td>
                <td>
                  <n-input
                    v-model:value="u.github"
                    size="small"
                    aria-label="GitHub ID"
                    placeholder="可留空"
                  />
                </td>
                <td>
                  <n-input
                    v-model:value="u.qq"
                    size="small"
                    aria-label="QQ 号"
                    placeholder="可留空"
                  />
                </td>
                <td>
                  <n-select
                    v-model:value="u.role"
                    size="small"
                    :options="roleOptions"
                  />
                </td>
                <td>
                  <n-button size="tiny" @click="userRows.splice(i, 1)">
                    删除
                  </n-button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <div class="user-actions">
          <n-button size="small" @click="addUser">新增用户</n-button>
          <n-button
            size="small"
            type="primary"
            :loading="savingUsers"
            :disabled="busy"
            @click="saveUserRows"
          >
            保存用户
          </n-button>
        </div>
      </n-modal>

      <div class="section-head">
        <h3>文件状态</h3>
        <n-button
          size="small"
          :loading="savingTimes"
          :disabled="busy"
          @click="saveTimes"
        >
          更新入库时间清单
        </n-button>
        <div v-if="selectedCount" class="batch-actions">
          <n-button
            size="small"
            type="primary"
            :loading="running('save')"
            :disabled="busy"
            @click="runAction('save')"
          >
            批量保存({{ selectedCount }})
          </n-button>
          <n-button
            size="small"
            type="warning"
            :loading="running('archive')"
            :disabled="busy"
            @click="runAction('archive')"
          >
            批量过时存档({{ selectedCount }})
          </n-button>
        </div>
      </div>
      <n-alert
        v-if="notice"
        :type="notice.type"
        :bordered="false"
        role="status"
        aria-live="polite"
      >
        {{ notice.message }}
        <details v-if="notice.failures.length">
          <summary>查看未完成项目及原因</summary>
          <ul class="failures">
            <li v-for="(failure, i) in notice.failures" :key="i">
              {{ failure }}
            </li>
          </ul>
        </details>
      </n-alert>
      <p class="sort-hint">
        表头只全选本页。跨页操作请单独选择全部筛选结果。更改筛选条件会清空勾选。
      </p>
      <doc-filters
        v-slot="{ rows: filteredRows, allRows }"
        :docs="docs"
        :archived-numbers="archived"
        @page="onPage"
        @filter-change="clearSelection"
      >
        <div v-if="allRows.length > filteredRows.length" class="batch-actions">
          <n-button
            size="small"
            :disabled="busy"
            @click="selectAcrossPages(allRows)"
            >跨页选择全部筛选结果（不含存档）</n-button
          >
          <span v-if="acrossPages && selectedCount"
            >已跨页选择 {{ selectedCount }} 个文件</span
          >
          <n-button
            v-if="selectedCount"
            size="small"
            :disabled="busy"
            @click="clearSelection"
            >清空已选</n-button
          >
        </div>
        <div v-if="filteredRows.length" class="table-scroll">
          <table class="grid docs">
            <thead>
              <tr>
                <th class="pick-col">
                  <n-checkbox
                    aria-label="全选本页未存档文件"
                    :checked="areAllSelectableSelected(filteredRows)"
                    :indeterminate="!areAllSelectableSelected(filteredRows) && filteredRows.some((d: DocTask) => selected.has(d.number))"
                    :disabled="busy || filteredRows.every(isArchived)"
                    @update:checked="(v: boolean) => toggleAll(v, filteredRows)"
                  />
                </th>
                <th>入库</th>
                <th>剧情</th>
                <th>译者</th>
                <th>翻译状态</th>
                <th>校对者</th>
                <th>校对状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              <tr v-for="d in filteredRows" :key="d.number">
                <td class="pick-col">
                  <n-checkbox
                    :checked="selected.has(d.number)"
                    :disabled="busy || isArchived(d)"
                    @update:checked="(v: boolean) => toggleSelected(d.number, v)"
                  />
                </td>
                <td class="source-time">
                  {{ formatGmt8(d.sourceCommitTime || '') }}
                </td>
                <td class="title">{{ d.title }}</td>
                <td>
                  <n-select
                    v-model:value="d.tr.user"
                    :disabled="busy"
                    size="small"
                    :options="userOptions"
                  />
                </td>
                <td>
                  <n-select
                    v-model:value="d.tr.state"
                    :disabled="busy"
                    size="small"
                    :options="stateOptions"
                  />
                </td>
                <td>
                  <n-select
                    v-model:value="d.pr.user"
                    :disabled="busy"
                    size="small"
                    :options="userOptions"
                  />
                </td>
                <td>
                  <n-select
                    v-model:value="d.pr.state"
                    :disabled="busy"
                    size="small"
                    :options="stateOptions"
                  />
                </td>
                <td>
                  <div class="actions">
                    <n-button
                      size="small"
                      type="primary"
                      :loading="running('save', d.number)"
                      :disabled="busy"
                      @click="runAction('save', d)"
                    >
                      保存
                    </n-button>
                    <n-button
                      v-if="isArchived(d)"
                      size="small"
                      type="success"
                      :loading="running('restore', d.number)"
                      :disabled="busy"
                      @click="runAction('restore', d)"
                    >
                      恢复
                    </n-button>
                    <n-button
                      v-else
                      size="small"
                      type="warning"
                      :loading="running('archive', d.number)"
                      :disabled="busy"
                      @click="runAction('archive', d)"
                    >
                      过时存档
                    </n-button>
                  </div>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <n-empty
          v-else-if="!loading"
          :description="docs.length ? '没有符合筛选条件的文件' : '暂无文件'"
        />
      </doc-filters>
    </template>
  </div>
</template>

<script setup lang="ts">
import { computed, onActivated, ref, watch } from 'vue'
import {
  NAlert,
  NButton,
  NCheckbox,
  NEmpty,
  NInput,
  NModal,
  NSelect,
} from 'naive-ui'
import PushHeader from '../translate/push/PushHeader.vue'
import DocFilters from './DocFilters.vue'
import { store } from '../../store'
import {
  users,
  displayUser,
  isAdmin,
  loadUsers,
  saveMyName,
  saveUsers,
  type UserRole,
  type WorkUser,
} from '../../helper/users'
import {
  WORK_OWNER,
  WORK_REPO,
  STATES,
  canonicalOperator,
  createWorkIssue,
  docFromIssue,
  fillDocSourceCommitTimes,
  formatGmt8,
  isArchivedIssue,
  pushContentToWorkPath,
  restoreIssue,
  saveSourceTimes,
  stagePathForTitle,
  type DocTask,
} from '../../helper/workflow'
import {
  archiveBatch,
  replaceProofreadsBatch,
  saveAdminBatch,
  type BatchResult,
} from '../../helper/work-batch'

interface UserRow {
  id: string
  github: string
  role: UserRole
  qq: string
}

const loading = ref(false)
const savingUsers = ref(false)
const savingMe = ref(false)
const savingTimes = ref(false)
const uploading = ref(false)
const actionNames = {
  save: '保存',
  archive: '存档',
  replace: '替换校对稿',
  restore: '恢复',
}
type Action = keyof typeof actionNames
const operation = ref<{ action: Action; number?: number } | null>(null)
const busy = computed(
  () =>
    !!operation.value ||
    loading.value ||
    savingMe.value ||
    savingUsers.value ||
    savingTimes.value ||
    uploading.value
)
const notice = ref<{
  type: 'info' | 'success' | 'warning' | 'error'
  message: string
  failures: string[]
} | null>(null)
function running(action: Action, number?: number) {
  return operation.value?.action === action && operation.value.number === number
}
const showUsers = ref(false)
const userError = ref('')
const error = ref('')
const docs = ref<DocTask[]>([])
// 保留上次从工单载入或成功保存时的状态。下拉框仅编辑表格中的副本。
const originals = new Map<number, DocTask>()
function copyDoc(d: DocTask): DocTask {
  return { ...d, tr: { ...d.tr }, pr: { ...d.pr } }
}
function hasEdits() {
  return docs.value.some((d) => {
    const old = originals.get(d.number)
    return (
      !old ||
      old.tr.user !== d.tr.user ||
      old.tr.state !== d.tr.state ||
      old.pr.user !== d.pr.user ||
      old.pr.state !== d.pr.state
    )
  })
}
const archived = ref<Set<number>>(new Set())
const selected = ref<Set<number>>(new Set())
const acrossPages = ref(false)
const userRows = ref<UserRow[]>([])
const myName = ref('')
const uploadInput = ref<HTMLInputElement | null>(null)
const uploadFile = ref<File | null>(null)
const uploadTitle = ref('')
const uploadStage = ref<'ai' | 'translated' | 'proofread'>('ai')
let lastRefreshAt = 0

const me = computed(() => store.octokitWrapper?.userMeta?.username || '')
const canAdmin = computed(() => isAdmin(me.value))
const selectedCount = computed(() => selected.value.size)
const canUpload = computed(
  () => !!uploadFile.value && !!uploadTitle.value.trim()
)

const roleOptions = [
  { label: '用户', value: 'user' },
  { label: '管理', value: 'admin' },
]
const stateOptions = STATES.map((s) => ({ label: s, value: s }))
const uploadStageOptions = [
  { label: 'AI机翻CSV', value: 'ai' },
  { label: '人工翻译CSV', value: 'translated' },
  { label: '人工校对CSV', value: 'proofread' },
]
const userOptions = computed(() => [
  { label: '未认领', value: '' },
  ...Object.entries(users)
    .map(([id, u]) => ({
      label: `${id} (${u.github ? `GitHub: ${u.github}` : `QQ: ${u.qq}`})`,
      value: u.github || (u.qq ? `qq-${u.qq}` : ''),
    }))
    .filter((option) => option.value),
])

function syncUserRows() {
  userRows.value = Object.entries(users)
    .map(([id, u]) => ({
      id,
      github: u.github || '',
      role: u.role,
      qq: u.qq || '',
    }))
    .sort((a, b) => a.id.localeCompare(b.id))
  myName.value = displayUser(me.value)
}

function addUser() {
  userRows.value.push({ id: '', github: '', role: 'user', qq: '' })
}

function isArchived(d: DocTask) {
  return archived.value.has(d.number)
}

function toggleSelected(n: number, v: boolean) {
  const next = new Set(selected.value)
  v ? next.add(n) : next.delete(n)
  selected.value = next
  if (!next.size) acrossPages.value = false
}
function clearSelection() {
  selected.value = new Set()
  acrossPages.value = false
}
function onPage(rows: DocTask[]) {
  if (!acrossPages.value && selected.value.size) {
    selected.value = new Set(
      rows.filter((d) => selected.value.has(d.number)).map((d) => d.number)
    )
  }
}
function selectAcrossPages(rows: DocTask[]) {
  clearSelection()
  toggleAll(true, rows)
  acrossPages.value = !!selected.value.size
}
function areAllSelectableSelected(visible: DocTask[]) {
  const selectable = visible.filter((d) => !isArchived(d))
  return (
    selectable.length > 0 &&
    selectable.every((d) => selected.value.has(d.number))
  )
}
function toggleAll(v: boolean, visible: DocTask[]) {
  const next = new Set(selected.value)
  visible
    .filter((d) => !isArchived(d))
    .forEach((d) => (v ? next.add(d.number) : next.delete(d.number)))
  selected.value = next
  if (!next.size) acrossPages.value = false
}

async function refresh() {
  const wrapper = store.octokitWrapper
  const username = me.value
  const isCurrent = () =>
    wrapper === store.octokitWrapper && username === me.value
  if (!wrapper || busy.value) return
  if (hasEdits() && !confirm('刷新将放弃表格中的未保存修改。继续？')) return
  loading.value = true
  error.value = ''
  try {
    const [, issues] = await Promise.all([
      loadUsers(wrapper),
      wrapper.listIssues(WORK_OWNER, WORK_REPO, { state: 'all' }),
    ])
    if (!isCurrent()) return
    syncUserRows()
    const nextArchived = new Set<number>()
    const loaded = (issues as any[])
      .filter((i) => !i.pull_request)
      .map((i) => {
        if (isArchivedIssue(i)) nextArchived.add(i.number)
        const d = docFromIssue(i)
        // 归一到下拉选项用的规范身份，否则 qq-xxx 或历史个人 ID 会原样裸露在下拉里
        d.tr.user = canonicalOperator(d.tr.user)
        d.pr.user = canonicalOperator(d.pr.user)
        return d
      })
    // 入库时间来自 source_times.json，一个请求灌满缓存；分页与「入库」列都靠它。
    // 填充函数会按时间重排，这里再按文件名排回来——页内按名字看着才顺。
    const timed = await fillDocSourceCommitTimes(wrapper, loaded)
    if (!isCurrent()) return
    docs.value = timed.sort((a, b) => a.title.localeCompare(b.title))
    originals.clear()
    for (const d of docs.value) originals.set(d.number, copyDoc(d))
    archived.value = nextArchived
    clearSelection()
    notice.value = null
    lastRefreshAt = Date.now()
  } catch (e: any) {
    if (isCurrent()) error.value = `加载失败：${e?.message || e}`
  } finally {
    if (isCurrent()) loading.value = false
  }
}

async function saveMe() {
  if (!store.octokitWrapper || !me.value || busy.value) return
  savingMe.value = true
  try {
    await saveMyName(store.octokitWrapper, me.value, myName.value)
    syncUserRows()
  } catch (e: any) {
    alert(`保存个人ID失败：${e?.message || e}`)
  }
  savingMe.value = false
}

async function saveUserRows() {
  if (!store.octokitWrapper || busy.value) return
  const next: Record<string, WorkUser> = {}
  const githubIds = new Set<string>()
  const qqIds = new Set<string>()
  for (const [index, u] of userRows.value.entries()) {
    const id = u.id.trim()
    const github = u.github.trim()
    const qq = u.qq.trim()
    const row = `第 ${index + 1} 行`
    if (!id) return void (userError.value = `${row}缺少个人 ID`)
    if (!github && !qq)
      return void (userError.value = `${row}至少填写 GitHub ID 或 QQ 号`)
    if (qq && !/^\d+$/.test(qq))
      return void (userError.value = `${row}的 QQ 号只能包含数字`)
    if (next[id]) return void (userError.value = `个人 ID 重复：${id}`)
    const githubKey = github.toLocaleLowerCase()
    if (github && githubIds.has(githubKey))
      return void (userError.value = `GitHub ID 重复：${github}`)
    if (qq && qqIds.has(qq)) return void (userError.value = `QQ 号重复：${qq}`)
    if (github) githubIds.add(githubKey)
    if (qq) qqIds.add(qq)
    next[id] = { github, role: u.role, qq }
  }
  userError.value = ''
  savingUsers.value = true
  try {
    await saveUsers(store.octokitWrapper, next)
    syncUserRows()
  } catch (e: any) {
    alert(`保存用户失败：${e?.message || e}`)
  }
  savingUsers.value = false
}

// 入库时间清单只有这里写：一次生成，之后所有页面冷启动只要 1 个请求
async function saveTimes() {
  if (!store.octokitWrapper || busy.value) return
  if (!confirm(`为 ${docs.value.length} 个文件生成入库时间清单？首次会较慢。`))
    return
  savingTimes.value = true
  try {
    const n = await saveSourceTimes(store.octokitWrapper, docs.value)
    alert(`入库时间清单已更新，共 ${n} 条`)
  } catch (e: any) {
    alert(`生成失败：${e?.message || e}`)
  }
  savingTimes.value = false
}

function onUploadFile(e: Event) {
  const file = (e.target as HTMLInputElement).files?.[0] || null
  const previousTitle = uploadFile.value?.name.replace(/\.csv$/i, '')
  uploadFile.value = file
  if (!uploadTitle.value || uploadTitle.value === previousTitle)
    uploadTitle.value = file?.name.replace(/\.csv$/i, '') || ''
}

async function uploadDoc() {
  const wrapper = store.octokitWrapper
  const username = me.value
  const stage = uploadStage.value
  if (!wrapper || !uploadFile.value || busy.value) return
  const isCurrent = () =>
    wrapper === store.octokitWrapper && username === me.value
  const title = uploadTitle.value.trim().replace(/\.csv$/i, '')
  if (!title) return
  if (docs.value.some((d) => d.title === title)) {
    alert('已存在同名工单，请在文件状态里处理')
    return
  }
  uploading.value = true
  try {
    const content = await fileToB64(uploadFile.value)
    if (!isCurrent()) return
    await pushContentToWorkPath(
      wrapper,
      stagePathForTitle(title, stage),
      content,
      `上传 ${title}`
    )
    if (!isCurrent()) return
    const issue = await createWorkIssue(wrapper, title, stage, username)
    if (!isCurrent()) return
    if (uploadInput.value) uploadInput.value.value = ''
    uploadFile.value = null
    uploadTitle.value = ''
    const [doc] = await fillDocSourceCommitTimes(wrapper, [docFromIssue(issue)])
    if (!isCurrent()) return
    originals.set(doc.number, copyDoc(doc))
    docs.value.push(doc)
    docs.value.sort((a, b) => a.title.localeCompare(b.title))
  } catch (e: any) {
    if (isCurrent()) alert(`上传失败：${e?.message || e}`)
  } finally {
    if (isCurrent()) uploading.value = false
  }
}

// CSV 文件 → base64（UTF-8）
async function fileToB64(file: File): Promise<string> {
  const bytes = new TextEncoder().encode(await file.text())
  let bin = ''
  bytes.forEach((b) => (bin += String.fromCharCode(b)))
  return btoa(bin)
}

// 文件与工单必须一一对应。重名文件不参与提交，也不会覆盖另一份选择。
const replaceInput = ref<HTMLInputElement | null>(null)
const replaceFiles = ref<File[]>([])
function onReplaceFiles(e: Event) {
  const input = e.target as HTMLInputElement
  if (input.files?.length) replaceFiles.value = Array.from(input.files)
  input.value = ''
}
const replacements = computed(() => {
  const docsByTitle = new Map<string, DocTask | null>()
  for (const doc of docs.value)
    docsByTitle.set(doc.title, docsByTitle.has(doc.title) ? null : doc)
  const files = replaceFiles.value.map((file) => ({
    file,
    title: file.name
      .replace(/\.csv$/i, '')
      .replace(/_校对$/, '')
      .trim(),
  }))
  const seen = new Set<string>()
  for (const { title } of files) {
    if (seen.has(title)) docsByTitle.set(title, null)
    seen.add(title)
  }
  const matched: { doc: DocTask; file: File }[] = []
  const unmatched: string[] = []
  for (const { title, file } of files) {
    const doc = docsByTitle.get(title)
    if (doc) matched.push({ doc, file })
    else unmatched.push(file.name)
  }
  return { matched, unmatched }
})
const replaceMatched = computed(() => replacements.value.matched)
const replaceUnmatched = computed(() => replacements.value.unmatched)

async function runAction(action: Action, single?: DocTask) {
  const wrapper = store.octokitWrapper
  const username = me.value
  if (!wrapper || !canAdmin.value || busy.value) return
  const matches = replaceMatched.value
  const picked = single
    ? [single]
    : action === 'replace'
    ? matches.map((r) => r.doc)
    : docs.value.filter((d) => selected.value.has(d.number) && !isArchived(d))
  if (!picked.length) return
  if (
    action === 'archive' &&
    !single &&
    !confirm(`过时存档 ${picked.length} 个文件？`)
  )
    return
  if (
    action === 'replace' &&
    !confirm(
      `将一次提交 ${matches.length} 个校对稿的替换结果。旧稿按需备份，记录与校对 TXT 同步更新。校对者沿用已保存的认领人。继续？`
    )
  )
    return

  const label = actionNames[action]
  const isCurrent = () =>
    store.octokitWrapper === wrapper && me.value === username && canAdmin.value
  const progress = (message: string) => {
    if (isCurrent()) notice.value = { type: 'info', message, failures: [] }
  }
  operation.value = { action, number: single?.number }
  progress(`正在${label} ${picked.length} 个文件…`)
  try {
    let result: BatchResult
    if (action === 'save') {
      const items = picked.map((doc) => ({
        doc: copyDoc(doc),
        original: originals.get(doc.number)!,
        translatorDisplay: displayUser(doc.tr.user),
      }))
      result = await saveAdminBatch(wrapper, items, progress, isCurrent)
    } else if (action === 'archive') {
      result = await archiveBatch(
        wrapper,
        picked.map(copyDoc),
        progress,
        isCurrent
      )
    } else if (action === 'replace') {
      const items = matches.map(({ doc, file }) => {
        const saved = originals.get(doc.number)!
        return {
          doc: saved,
          file,
          operatorGithub: canonicalOperator(saved.pr.user) || username,
          translatorDisplay: displayUser(saved.tr.user),
        }
      })
      result = await replaceProofreadsBatch(wrapper, items, progress, isCurrent)
    } else {
      if (!single) return
      await restoreIssue(wrapper, single.number)
      result = { done: [single.number], skipped: [], failed: [] }
    }
    if (!isCurrent()) return

    // 仅回填成功行。保留未选行、未保存编辑和失败项，不重新下载整份工单列表。
    const complete = new Set([...result.done, ...result.skipped])
    if (action === 'replace') {
      const used = new Set(
        matches.filter((r) => complete.has(r.doc.number)).map((r) => r.file)
      )
      replaceFiles.value = replaceFiles.value.filter((file) => !used.has(file))
    } else {
      for (const d of picked) {
        if (!complete.has(d.number)) continue
        if (action === 'save') originals.set(d.number, copyDoc(d))
        if (action === 'archive') archived.value.add(d.number)
        if (action === 'restore') archived.value.delete(d.number)
        selected.value.delete(d.number)
      }
      if (!selected.value.size) acrossPages.value = false
    }
    const titles = new Map(picked.map((d) => [d.number, d.title]))
    const failures = result.failed.map(
      (f) => `#${f.number} ${titles.get(f.number) || ''}：${f.reason}`
    )
    const summary = [
      `${label}完成 ${complete.size}/${picked.length}`,
      result.skipped.length ? `其中 ${result.skipped.length} 项无需更改` : '',
      result.commitSha ? '文件已合并为一次提交' : '',
      failures.length ? `${failures.length} 项未完成，可核对后重试` : '',
    ]
    notice.value = {
      type: failures.length ? 'warning' : 'success',
      message: summary.filter(Boolean).join('，'),
      failures,
    }
  } catch (e: any) {
    if (isCurrent())
      notice.value = {
        type: 'error',
        message: `${label}失败：${e?.message || e}`,
        failures: [],
      }
  } finally {
    if (wrapper === store.octokitWrapper && username === me.value)
      operation.value = null
  }
}

watch(
  [(): object | null => store.octokitWrapper, me],
  ([wrapper, username]) => {
    loading.value = false
    uploading.value = false
    operation.value = null
    originals.clear()
    docs.value = []
    archived.value.clear()
    clearSelection()
    replaceFiles.value = []
    uploadFile.value = null
    uploadTitle.value = ''
    if (uploadInput.value) uploadInput.value.value = ''
    notice.value = null
    if (wrapper && username) refresh()
  },
  { immediate: true }
)
onActivated(() => {
  if (
    me.value &&
    !busy.value &&
    !hasEdits() &&
    !selectedCount.value &&
    !replaceFiles.value.length &&
    Date.now() - lastRefreshAt > 30_000
  )
    refresh()
})
</script>

<script lang="ts">
export default {
  name: 'AdminPanel',
}
</script>

<style scoped>
.admin {
  max-width: 1120px;
  margin: 0 auto;
  text-align: left;
}
.hint {
  color: #64748b;
}
.toolbar,
.profile,
.upload,
.user-actions,
.section-head,
.batch-actions,
.actions {
  display: flex;
  gap: 8px;
  align-items: center;
  flex-wrap: wrap;
}
.toolbar {
  margin: 10px 0;
}
h3 {
  margin: 18px 0 8px;
  font-size: 16px;
}
.user-actions {
  margin-bottom: 10px;
}
.user-rule {
  margin-bottom: 8px;
}
.section-head {
  justify-content: space-between;
  margin-top: 18px;
  gap: 12px;
}
.section-head h3 {
  margin: 0 0 8px;
}
.batch-actions {
  margin-bottom: 8px;
}
.failures {
  max-height: 180px;
  overflow-y: auto;
  overflow-wrap: anywhere;
  padding-left: 24px;
  margin: 4px 0;
}
.table-scroll {
  overflow-x: auto;
  border: 1px solid #e2e8f0;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.82);
  margin-bottom: 8px;
}
.grid {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
}
.grid th,
.grid td {
  border-bottom: 1px solid #e2e8f0;
  padding: 7px 6px;
  text-align: left;
}
.grid tbody tr:last-child td {
  border-bottom: 0;
}
.grid th {
  color: #64748b;
  font-weight: 500;
  font-size: 13px;
  background: #f8fafc;
}
.profile .n-input {
  max-width: 220px;
}
.upload {
  margin-bottom: 10px;
}
.replace-preview {
  font-size: 12px;
  margin: -2px 0 12px;
  line-height: 1.6;
}
.replace-preview .ok {
  color: #16a34a;
}
.replace-preview .warn {
  color: #ea580c;
}
.replace-preview .tip {
  color: #64748b;
}
.upload .n-input {
  max-width: 320px;
}
.upload .n-select {
  width: 130px;
}
.pick-col {
  width: 34px;
  text-align: center;
}
.users th:nth-child(1) {
  width: 22%;
}
.users th:nth-child(2) {
  width: 25%;
}
.users {
  min-width: 560px;
}
.docs {
  min-width: 1060px;
}
.users th:nth-child(3) {
  width: 22%;
}
.users th:nth-child(4) {
  width: 15%;
}
.users th:nth-child(5) {
  width: 8%;
}
/* 列宽按位置指定，改动列顺序时必须同步这里：
   1 勾选 / 2 入库 / 3 剧情 / 4 译者 / 5 翻译状态 / 6 校对者 / 7 校对状态 / 8 操作 */
.docs th:nth-child(2) {
  width: 96px;
}
.docs th:nth-child(3) {
  width: 28%;
}
.docs th:nth-child(4),
.docs th:nth-child(6) {
  width: 17%;
}
.docs th:nth-child(5),
.docs th:nth-child(7) {
  width: 110px;
}
.docs th:nth-child(8) {
  width: 190px;
}
.docs th:nth-child(8),
.docs td:nth-child(8) {
  text-align: center;
}
.docs .actions {
  justify-content: center;
  flex-wrap: nowrap;
}
.docs .actions :deep(.n-button) {
  min-width: 70px;
  height: 30px;
  padding: 0 10px;
}
.docs .actions :deep(.n-button__content) {
  white-space: nowrap;
}
.title {
  word-break: break-all;
  font-weight: 600;
}
.sort-hint {
  margin: 6px 0 0;
  color: #64748b;
  font-size: 12px;
}
.source-time {
  color: #64748b;
  font-size: 12px;
  white-space: nowrap;
}

@media (max-width: 720px) {
  .profile,
  .upload,
  .section-head,
  .batch-actions {
    align-items: stretch;
  }

  .profile .n-input,
  .upload .n-input,
  .upload .n-select {
    max-width: none;
    width: 100%;
  }

  .profile :deep(.n-button),
  .upload :deep(.n-button),
  .user-actions :deep(.n-button),
  .batch-actions :deep(.n-button) {
    min-height: 36px;
  }

  .section-head {
    display: block;
  }

  .users {
    min-width: 520px;
  }

  .docs {
    min-width: 940px;
  }
}
</style>
