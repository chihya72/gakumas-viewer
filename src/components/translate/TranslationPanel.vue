// TranslationPanel.vue

<script setup lang="ts">
import Communication from './CommunicationLogs.vue'
import PushPanel from './push/PushPanel.vue'
import PushHeader from './push/PushHeader.vue'
import {
  NInput,
  NInputGroup,
  NButton,
  NIcon,
  NTooltip,
  NModal,
  NSpace,
  NBadge,
  useNotification,
  NDropdown,
  NDrawer,
  NDrawerContent,
} from 'naive-ui'
import {
  LogoGithub,
  Raw,
  VolumeFileStorage,
  Repeat,
  UpToTop,
  Download,
  // Share,
} from '@vicons/carbon'
import { ref, onMounted, nextTick, computed, watch, h } from 'vue'
import type { Component } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { store } from '../../store'
import { DataSource } from '../../helper/enum-interfaces'
import { initTranslatedStoryIndex, parseGithubBlobUrl } from '../../helper/path'
import { extractInfoFromCsvText } from '../../helper/csv'
import { translateDataLines } from '../../helper/translate'
import {
  WORK_OWNER,
  WORK_REPO,
  TRACK_LABEL,
  docFromIssue,
  myStatusOf,
  applyTrack,
  StaleRevisionError,
  WORK_BRANCH,
  completeStage,
  draftInfoOf,
  fetchRecordForWrite,
  formatGmt8,
  saveDraft,
  type TrackKey,
  validateRowsHtmlTags,
  type MyStatus,
} from '../../helper/workflow'
import { displayUser } from '../../helper/users'
import HistoryIcon from '../icon/HistoryIcon.vue'
import RenameIcon from '../icon/RenameIcon.vue'
import OpenAIIcon from '../icon/OpenAIIcon.vue'
import LoadingSpin from '../icon/LoadingSpin.vue'
import TaskCompleteIcon from '../icon/TaskCompleteIcon.vue'
import CsvFilenameSetter from './modal/CsvFilenameSetter.vue'
import AutoTranslateModal from './modal/AutoTranslateModal.vue'
import { inject } from '@vercel/analytics'

// inject()

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const showSwitchModal = ref(false)
const isRotating = ref(false)
const notification = useNotification()

const REMOTE = DataSource.Remote
const BROWSER = DataSource.Browser

const renderIcon = (icon: Component) => {
  return () => {
    return h(NIcon, null, {
      default: () => h(icon),
    })
  }
}

const completeOptions = [
  {
    label: t('translate.tab.push'),
    key: 'push',
    // disabled: true, // keep disabled as the functions are still in dev
    icon: renderIcon(LogoGithub),
  },
  {
    label: t('translate.tab.download'),
    key: 'download',
    icon: renderIcon(Download),
  },
]

const showCompleteDropdown = ref(false)
const showPushDrawer = ref(false)

function handleCompleteSelect(key: string) {
  if (key === 'download') {
    communication?.value?.downloadData()
    inject({
      beforeSend: (event) => {
        event.url = event.url.replace('/translate', '/download')
        return event
      },
    })
  }
  if (key === 'push') {
    if (!communication.value) {
      alert('error: communication component not loaded')
      return
    }
    communication.value.updateBase64Content()
    showPushDrawer.value = true
    inject({
      beforeSend: (event) => {
        event.url = event.url.replace('/translate', '/push')
        return event
      },
    })
  }
}

const csvUrl = ref('')
const communication = ref<InstanceType<typeof Communication> | null>(null)
const fileInput = ref<InstanceType<typeof HTMLInputElement> | null>(null)
const urlInput = ref<InstanceType<typeof NInput> | null>(null)
const showCsvFilenameSetter = ref(false)
// TODO: use this variable as extra reminder
const csvFilenameSetterExtraInfo = ref('')

const translatedCsvUrl = computed(() => {
  if (communication.value) return communication.value.translatedCsvUrl
  return null
})

const pretranslatedCsvUrl = computed(() => {
  if (communication.value) return communication.value.pretranslatedCsvUrl
  return null
})

// ===== 工作台协作：底部「完成」按钮按身份变，保存/完成直推工作仓库，无推送面板 =====
const me = computed(() => store.octokitWrapper?.userMeta?.username || '')
const issueNumber = computed(() => {
  const n = Number(route.query.issue)
  return route.query.issue && !isNaN(n) ? n : null
})
const isWorkFile = computed(() => {
  if (!issueNumber.value) return false
  try {
    parseGithubBlobUrl(store.sourceUrl)
    return true
  } catch {
    return false
  }
})
const workStatus = ref<MyStatus>({
  activeRole: null,
  blocked: false,
  blockMsg: '',
})
const workStatusLoaded = ref(false)
// 当前翻译轨的认领人：校对完成时署名行要沿用他，而不是改成校对者
const trUser = ref('')
// 打开时的版本号，提交时用来判断有没有被别人抢先完成；-1 表示未知
const baseRevision = ref(-1)
// file_id 一律取自 Issue 标题。CSV 路径的 basename 不是 file_id
// （proofread_csv/adv/pstory/003/hski/final-failure-01.csv 的 basename 只是 final-failure-01），
// 用它当 file_id 会把记录写到不存在的工单上。
const workTitle = ref('')
let statusVersion = 0
let contentReady = Promise.resolve(false)
async function loadWorkStatus() {
  const version = ++statusVersion
  const wrapper = store.octokitWrapper
  const issueId = issueNumber.value
  trUser.value = ''
  baseRevision.value = -1
  workTitle.value = ''
  workStatus.value = { activeRole: null, blocked: false, blockMsg: '' }
  workStatusLoaded.value = false
  store.readOnly = isWorkFile.value
  if (
    route.path !== '/translate' ||
    !issueId ||
    !wrapper?.userMeta ||
    !isWorkFile.value ||
    route.hash.slice(1) !== store.sourceUrl
  ) {
    workStatusLoaded.value = true
    return
  }
  try {
    const issue = await wrapper.getIssue(WORK_OWNER, WORK_REPO, issueId)
    if (version !== statusVersion) return
    const doc = docFromIssue(issue)
    const { owner, repo, branch, path } = parseGithubBlobUrl(store.sourceUrl)
    if (
      owner !== WORK_OWNER ||
      repo !== WORK_REPO ||
      branch !== WORK_BRANCH ||
      ![doc.aiPath, doc.translatedPath, doc.proofreadPath].includes(path)
    )
      throw new Error('文件路径与工单不符，请从工作台重新打开')
    const role = route.query.role
    const status = myStatusOf(
      doc.tr,
      doc.pr,
      me.value,
      role === 'tr' || role === 'pr' ? role : undefined
    )
    if (status.activeRole) {
      const active = status.activeRole
      // 从 API 读取版本，避免 raw 缓存把自己的上次提交误判为冲突。
      const record = await fetchRecordForWrite(wrapper, issue.title)
      if (version !== statusVersion) return
      const key = active === 'tr' ? 'translation' : 'proofread'
      baseRevision.value = Number(record[key]?.revision || 0)
      await prepareDraft(record, active, version)
      if (version !== statusVersion) return
    }
    workTitle.value = issue.title
    trUser.value = doc.tr.user
    workStatus.value = status
    store.readOnly = !status.activeRole || status.blocked || !!status.finished
  } catch (e: any) {
    if (version === statusVersion)
      notification.error({
        content: '工单加载失败：' + (e?.message || e),
        duration: 5000,
      })
  } finally {
    if (version === statusVersion) workStatusLoaded.value = true
  }
}

async function prepareDraft(record: any, role: TrackKey, version: number) {
  const info = draftInfoOf(record, role, me.value)
  if (!info) return
  if (!info.mine) {
    notification.warning({
      content: `${info.displayId} 存有一份未完成的草稿，本次不会自动恢复`,
      duration: 4000,
    })
    return
  }
  if (info.stale) {
    notification.warning({
      content: `你的草稿基于第 ${info.basedOnRevision} 版，正式稿已更新到第 ${baseRevision.value} 版，已跳过恢复以免覆盖新稿`,
      duration: 6000,
    })
    return
  }
  try {
    // 同时等正式稿和草稿就绪，已切换文件、工序或账号时不再恢复。
    const [loaded, file] = await Promise.all([
      contentReady,
      store.octokitWrapper!.getContent(
        WORK_OWNER,
        WORK_REPO,
        WORK_BRANCH,
        info.path,
        true
      ),
    ])
    if (!loaded || version !== statusVersion || !communication.value) return
    communication.value.applyCsvText(base64ToUtf8((file as any).content))
    notification.info({
      content: `已恢复中途保存的草稿（${formatGmt8(info.timestamp)}）`,
      duration: 3000,
    })
  } catch (e: any) {
    if (version === statusVersion)
      notification.warning({
        content: '草稿未恢复：' + (e?.message || e),
        duration: 5000,
      })
  }
}

const savingDraft = ref(false)
const completing = ref(false)
const importing = ref(false)
const busy = computed(
  () => savingDraft.value || completing.value || importing.value
)
async function onSaveDraft() {
  if (busy.value || !workStatusLoaded.value || store.readOnly) return
  const role = workStatus.value.activeRole
  if (!role || !issueNumber.value || !store.octokitWrapper) return
  if (!communication.value) return
  communication.value.updateBase64Content()
  const content = store.base64content
  if (!content) return
  savingDraft.value = true
  try {
    const { path } = parseGithubBlobUrl(store.sourceUrl)
    const { draftRevision } = await saveDraft(store.octokitWrapper, {
      fileId: workTitle.value,
      baseRevision: baseRevision.value,
      role,
      sourcePath: path,
      contentB64: content,
      operatorGithub: me.value,
    })
    notification.success({
      content: `已中途保存（第 ${draftRevision} 次），正式稿未改动`,
      duration: 2000,
    })
  } catch (e: any) {
    alert(`中途保存失败：${e?.message || e}`)
  } finally {
    savingDraft.value = false
  }
}

// 底部按钮文案：有角色→翻译完成/校对完成；校对被挡→待翻译完成；否则→保存
const completeLabel = computed(() => {
  // 工作任务(带 issue)加载状态期间显示占位，避免"保存"闪一下再变"翻译完成"
  if (issueNumber.value && !workStatusLoaded.value) return '…'
  const r = workStatus.value.activeRole
  if (r) return `${TRACK_LABEL[r]}完成`
  if (workStatus.value.blocked) return '待翻译完成'
  if (workStatus.value.finished) return '已完成'
  if (isWorkFile.value) return '只读'
  return t('translate.tab.download')
})
function base64ToUtf8(b64: string): string {
  const bin = atob(b64.replace(/\n/g, ''))
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}
// 取当前编辑内容并校验。
// 这里刻意不再回写「打开时的那个文件」——新翻译是从 ai_csv 打开的，
// 回写会把人工译文覆盖到机翻稿上（已污染 15 个 ai_csv）。
// 正式产物由 completeStage 写，中途内容由「中途保存」写草稿。
function prepareContent(): boolean {
  if (!communication.value || !store.octokitWrapper || !isWorkFile.value)
    return false
  communication.value.updateBase64Content()
  if (!store.base64content) return false
  const { data } = extractInfoFromCsvText(base64ToUtf8(store.base64content))
  const tagErrors = validateRowsHtmlTags(data)
  if (tagErrors.length) {
    alert(`HTML标签无效，禁止提交：\n${tagErrors.slice(0, 5).join('\n')}`)
    return false
  }
  return true
}
async function onCompleteClick() {
  if (busy.value || !workStatusLoaded.value) return
  if (workStatus.value.blocked) {
    alert(workStatus.value.blockMsg)
    return
  }
  if (workStatus.value.finished) return // 已完成：只读展示，无操作
  // 非工作文件：退化为下载
  if (!isWorkFile.value) {
    communication?.value?.downloadData()
    return
  }
  if (!workStatus.value.activeRole) {
    alert('未认领当前工序，不能提交')
    return
  }
  const role = workStatus.value.activeRole
  const issueId = issueNumber.value
  const wrapper = store.octokitWrapper
  const operator = me.value
  const title = workTitle.value
  const version = statusVersion
  if (!issueId || !wrapper || !prepareContent() || !store.base64content) return
  const { path } = parseGithubBlobUrl(store.sourceUrl)
  completing.value = true
  let committed = false
  try {
    await completeStage(wrapper, {
      fileId: title,
      role,
      sourcePath: path,
      contentB64: store.base64content,
      operatorGithub: operator,
      translatorDisplay: displayUser(
        role === 'tr' ? operator : trUser.value || operator
      ),
      baseRevision: baseRevision.value,
    })
    committed = true
    // 用户可能已切到别的工单，状态仍然只更新此次提交的工单。
    await applyTrack(wrapper, issueId, role, { user: operator, state: '完成' })
    notification.success({
      content: `${title} ${TRACK_LABEL[role]}已完成`,
      duration: 2000,
    })
    if (version === statusVersion && route.path === '/translate')
      router.push('/')
  } catch (e: any) {
    if (committed) {
      alert(
        `${title} 文件已提交，但工单 #${issueId} 状态更新失败：${
          e?.message || e
        }。请刷新工作台核对。`
      )
    } else {
      alert(
        e instanceof StaleRevisionError
          ? e.message
          : `${TRACK_LABEL[role]}提交失败：${e?.message || e}`
      )
    }
  } finally {
    completing.value = false
  }
}

// 在当前路由的内容加载启动后读取工单，合并同一轮的文件、角色和账号变化。
watch(
  [
    () => route.path,
    issueNumber,
    () => route.query.role,
    me,
    () => communication.value?.loadVersion,
  ],
  loadWorkStatus,
  { flush: 'post' }
)
onMounted(loadDataFromLocation)
watch(
  [
    () => route.path,
    () => route.hash,
    issueNumber,
    () => route.query.role,
    () => route.query.forceReload,
  ],
  (
    [path, hash, issue, role, reload],
    [oldPath, oldHash, oldIssue, oldRole]
  ) => {
    if (path !== '/translate' || !hash) return
    if (
      reload ||
      path !== oldPath ||
      issue !== oldIssue ||
      role !== oldRole ||
      (hash !== oldHash && route.query.source === DataSource.Remote)
    ) {
      loadDataFromLocation()
    }
  }
)

function loadDataFromLocation() {
  if (!route.hash || !communication.value) return
  const id = route.hash.slice(1)
  let source = route.query.source as DataSource | undefined
  if (!source) {
    source = store.saves.getItem(id) ? DataSource.Browser : DataSource.Remote
    if (source === DataSource.Browser) {
      notification.info({
        content: t('translate.loadHistoryInfo'),
        duration: 1000,
      })
    }
  }
  csvUrl.value = id
  contentReady = communication.value.loadDataFromSourceInput(id, source)
  // 先规范地址，避免旧文件加载结束时改写新页面的 URL 或工单身份。
  if (route.query.forceReload || !route.query.source) {
    router.replace({
      path: route.path,
      hash: route.hash,
      query: { ...route.query, source, forceReload: undefined },
    })
  }
  nextTick(() => urlInput.value?.scrollTo({ behavior: 'smooth', left: 10000 }))
}

async function handleFileChange(e: Event) {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  const editor = communication.value
  if (!file || !editor || busy.value) return
  if (issueNumber.value && isWorkFile.value) {
    // 工单内只替换译文，不将来源切为独立本地文件。
    if (
      !workStatusLoaded.value ||
      store.readOnly ||
      editor.isLoading ||
      !editor.data.length
    )
      return alert('当前工单尚未就绪或只读，无法导入译文。')
    const version = statusVersion
    importing.value = true
    try {
      const text = await file.text()
      if (version === statusVersion) editor.applyCsvText(text)
    } catch (e: any) {
      alert('导入失败：' + (e?.message || e))
    } finally {
      importing.value = false
    }
    return
  }
  csvUrl.value = ''
  router.replace({ path: route.path, hash: '' })
  contentReady = editor.loadDataFromSourceInput(file, null)
}

function confirm() {
  const id = csvUrl.value.trim()
  if (!id) return
  if (route.hash === '#' + id && route.query.source === DataSource.Remote) {
    loadDataFromLocation()
    return
  }
  // 手动换地址时不能带走原文件的 issue 和 role。
  router.replace({
    path: route.path,
    hash: '#' + id,
    query: { source: DataSource.Remote, forceReload: '1' },
  })
}

async function to(source: DataSource | undefined, id: string) {
  showSwitchModal.value = false
  router.push({
    path: route.path,
    query: {
      source,
      forceReload: '1',
    },
    hash: `#${id}`,
  })
}

async function tryReloadStoryIndex() {
  isRotating.value = true
  await initTranslatedStoryIndex()
  notification.success({
    content: t('translate.switch.reloadFinished'),
    duration: 1000,
  })
  isRotating.value = false
}

function toTop() {
  window.scrollTo({
    top: 0,
    left: 0,
  })
}

function clickSwitch() {
  fileInput.value?.click()
  showSwitchModal.value = false
}

const showAutoTranslateModel = ref(false)

// async function translateCommunication(token: string) {
//   if (!token) {
//     alert('no access token')
//     return
//   }
//   if (!communication.value) {
//     throw new Error('no data detected')
//   }
//   const total = communication.value.data.length
//   // const offset = 15
//   const offset = 25
//   let index = 0
//   const iter = Math.ceil(total / offset)
//   let counter = 0
//   try {
//     while (index < total) {
//       notification.info({
//         title: t('translate.tab.preTranslate'),
//         meta: `${t('translate.preTranslate.processing')}:  ${counter}/${iter}`,
//         duration: 30000,
//       })
//       const data = communication.value.getCurrentData(index, offset)
//       const translatedStrings = await translateDataLines(data, {
//         token,
//         withTag: true,
//       })
//       communication.value?.setCurrentTrans(
//         translatedStrings,
//         index,
//         index + offset < total ? offset : total - index
//       )
//       index += offset
//       counter += 1
//     }
//   } catch (e: any) {
//     if (e.response) {
//       alert(e.response.data)
//     } else {
//       alert(e)
//     }
//     console.error(e)
//     return
//   }
//   notification.success({
//     title: t('translate.tab.preTranslate'),
//     meta: t('translate.preTranslate.finished'),
//     duration: 2000,
//   })
// }

async function translateCommunication(
  token: string,
  offset = 25,
  withTag = true,
  saveOnCompletion = true
) {
  if (!token) {
    alert('no access token')
    return
  }
  if (!communication.value) {
    throw new Error('no data detected')
  }
  if (!Number.isInteger(offset) || offset < 1) {
    alert('请填写有效的每批行数')
    return
  }
  const editor = communication.value
  const originalRows = editor.data
  const version = statusVersion
  const isCurrent = () =>
    version === statusVersion && editor.data === originalRows
  const total = originalRows.length
  let failed = false
  let index = 0
  const iter = Math.ceil(total / offset)
  // let counter = 0

  // 创建一个信号量来控制并发数
  const semaphore = {
    count: 0,
    maxCount: 4,
    acquire() {
      return new Promise<void>((resolve) => {
        const interval = setInterval(() => {
          if (this.count < this.maxCount) {
            this.count++
            clearInterval(interval)
            resolve()
          }
        }, 50)
      })
    },
    release() {
      this.count--
    },
  }

  const tasks: Promise<void>[] = []

  try {
    notification.info({
      title: t('translate.tab.preTranslate'),
      meta: `${t('translate.preTranslate.processing')}: ${iter} batch(es)`,
      duration: 30000,
    })
    while (index < total) {
      await semaphore.acquire()
      if (!isCurrent()) return

      tasks.push(
        (async () => {
          try {
            const currentIndex = index
            const data = editor.getCurrentData(currentIndex, offset)
            const translatedStrings = await translateDataLines(data, {
              token,
              withTag,
            })
            if (!isCurrent()) return
            editor.setCurrentTrans(
              translatedStrings,
              currentIndex,
              currentIndex + offset < total ? offset : total - currentIndex
            )
            // counter += 1
          } catch (e: any) {
            if (!isCurrent()) return
            failed = true
            if (e.response) {
              alert(e.response.data)
            } else {
              alert(e)
            }
            console.error(e)
          } finally {
            semaphore.release()
          }
        })()
      )

      index += offset
    }

    await Promise.all(tasks)
    if (!isCurrent() || failed) return
    if (saveOnCompletion) {
      editor.saveCsvToLocalstorage()
    }
  } catch (e: any) {
    console.error(e)
    return
  }

  notification.success({
    title: t('translate.tab.preTranslate'),
    meta: t('translate.preTranslate.finished'),
    duration: 2000,
  })
}

const currentDialogueCount = computed(() => {
  if (communication.value) {
    return communication.value.data.length
  }
  return 0
})

// async function share() {
//   if (
//     navigator.canShare({
//       url: location.href,
//       text: 'from https://sc-viewer.top',
//     })
//   ) {
//     console.log(location.href)
//   }
//   await navigator.share({
//     url: location.href,
//     text: 'from https://sc-viewer.top',
//   })
// }

// const supportsShare = !!navigator.share

// function toGithub() {
//   if (csvUrl.value) {
//     window.open(csvUrl.value)
//   }
//   else {
//     window.open("https://github.com/ShinyGroup/SCTranslationData/tree/master/data/story")
//   }
// }

// let iconSrc = computed(()=>{
//   return "github.png"
// })
</script>
<template>
  <div class="input-row">
    <n-input-group class="url-input">
      <n-input
        ref="urlInput"
        v-model:value="csvUrl"
        placeholder="Json / CSV URL"
        clearable
        @keypress.enter="confirm"
      />
      <n-button type="info" @click="confirm">
        {{ t('common.confirm') }}
      </n-button>
      <n-tooltip v-if="!!store.currentMode" :show-arrow="false" trigger="hover">
        <template #trigger>
          <n-badge color="transparent" type="warning">
            <n-button
              tertiary
              type="default"
              :focusable="false"
              @click="showSwitchModal = true"
            >
              <n-icon size="30">
                <HistoryIcon v-if="store.currentMode === 'history'" />
                <LogoGithub v-if="store.currentMode === 'server'" />
                <Raw v-if="store.currentMode === 'raw'" />
                <VolumeFileStorage v-if="store.currentMode === 'file'" />
              </n-icon>
            </n-button>
            <template #value>
              <n-icon color="black" size="15">
                <Repeat />
              </n-icon>
            </template>
          </n-badge>
        </template>
        {{ t(`translate.switch.title`) }}
      </n-tooltip>
    </n-input-group>
  </div>
  <div class="input-row">
    <label> or </label>
    <input
      ref="fileInput"
      type="file"
      class="file-selector"
      :disabled="busy"
      @change="handleFileChange"
    />
  </div>
  <n-modal
    v-model:show="showSwitchModal"
    preset="card"
    style="width: 600px; max-width: 100%"
    :title="t(`translate.switch.title`)"
  >
    <n-space vertical class="explanation">
      <!-- <n-space align="center">
        <n-button
          tertiary
          type="info"
          class="mode-switch"
          @click="to(REMOTE, communication?.jsonUrl!)"
        >
          <template #icon>
            <Raw />
          </template>
          raw
        </n-button>
        <span>
          {{ t('translate.switch.explanation.raw') }}
        </span>
      </n-space> -->
      <n-space align="center">
        <n-button
          tertiary
          type="info"
          :disabled="!pretranslatedCsvUrl"
          class="mode-switch"
          @click="to(REMOTE, pretranslatedCsvUrl!)"
        >
          <template #icon>
            <OpenAIIcon />
          </template>
          GPT
        </n-button>
        <span>
          {{ t('translate.switch.explanation.gpt') }}
        </span>
        <n-tooltip v-if="!translatedCsvUrl" :show-arrow="false" trigger="hover">
          <template #trigger>
            <n-button circle size="tiny" @click="tryReloadStoryIndex">
              <template #icon>
                <loading-spin
                  :is-rotating="isRotating"
                  :size="12"
                ></loading-spin>
                <!-- <n-spin :rotate="isRotating" :size="12">
                  <template #icon>
                    <Renew class="mirror" />
                  </template>
                </n-spin> -->
              </template>
            </n-button>
          </template>
          {{ t('translate.switch.reloadTooltip') }}
        </n-tooltip>
      </n-space>
      <n-space align="center">
        <n-button
          tertiary
          type="info"
          :disabled="!translatedCsvUrl"
          class="mode-switch"
          @click="to(REMOTE, translatedCsvUrl!)"
        >
          <template #icon>
            <LogoGithub />
          </template>
          server
        </n-button>
        <span>
          {{ t('translate.switch.explanation.server') }}
        </span>
        <n-tooltip v-if="!translatedCsvUrl" :show-arrow="false" trigger="hover">
          <template #trigger>
            <n-button circle size="tiny" @click="tryReloadStoryIndex">
              <template #icon>
                <loading-spin
                  :is-rotating="isRotating"
                  :size="12"
                ></loading-spin>
                <!-- <n-spin :rotate="isRotating" :size="12">
                  <template #icon>
                    <Renew class="mirror" />
                  </template>
                </n-spin> -->
              </template>
            </n-button>
          </template>
          {{ t('translate.switch.reloadTooltip') }}
        </n-tooltip>
      </n-space>
      <n-space align="center">
        <n-button tertiary type="info" class="mode-switch" @click="clickSwitch">
          <template #icon>
            <VolumeFileStorage />
          </template>
          file
        </n-button>
        <span>
          {{ t('translate.switch.explanation.file') }}
        </span>
      </n-space>
      <n-space align="center">
        <n-button
          tertiary
          type="info"
          :disabled="!store.saves.getItem(communication?.jsonUrl!)"
          class="mode-switch"
          @click="to(BROWSER, communication?.jsonUrl!)"
        >
          <template #icon>
            <HistoryIcon></HistoryIcon>
          </template>
          history
        </n-button>
        <span>
          {{ t('translate.switch.explanation.history') }}
        </span>
      </n-space>
    </n-space>
  </n-modal>
  <AutoTranslateModal
    v-model:show-modal="showAutoTranslateModel"
    :do-translate="translateCommunication"
    :current-dialogue-count="currentDialogueCount"
  ></AutoTranslateModal>
  <CsvFilenameSetter
    :show-modal="showCsvFilenameSetter"
    :extra-info="csvFilenameSetterExtraInfo"
    @close-csv-filename-setter="
      () => {
        showCsvFilenameSetter = false
      }
    "
    @save="() => communication?.saveCsvToLocalstorage()"
  >
  </CsvFilenameSetter>
  <n-drawer
    v-model:show="showPushDrawer"
    placement="bottom"
    height="90%"
    closable
    :auto-focus="false"
  >
    <n-drawer-content :native-scrollbar="false">
      <template #header>
        <push-header :title="t('push.header.title')"></push-header>
      </template>
      <PushPanel></PushPanel>
    </n-drawer-content>
  </n-drawer>
  <!-- event from chapter change -->
  <Communication
    ref="communication"
    :csv-url="csvUrl"
    @load-data="
      (jsonUrl) => {
        to(undefined, jsonUrl)
      }
    "
  />
  <div v-if="!!communication?.data.length" class="toolbar">
    <!-- <n-button-group> -->
    <n-space>
      <!-- <n-button @click="showAutoTranslateModel = true">openai</n-button> -->
      <div class="clickable" @click="showAutoTranslateModel = true">
        <n-icon size="18"> <OpenAIIcon /> </n-icon><br />
        <n-button text type="default" :focusable="false">
          {{ t('translate.tab.preTranslate') }}</n-button
        >
      </div>
      <div class="clickable" @click="showCsvFilenameSetter = true">
        <n-icon size="18"> <RenameIcon /> </n-icon><br />
        <n-button text type="default" :focusable="false">
          {{ t('translate.tab.rename') }}</n-button
        >
      </div>
      <!-- 只在自己认领的工序里出现：写草稿，不动正式稿 -->
      <div
        v-if="workStatus.activeRole && !workStatus.finished"
        class="clickable"
        @click="onSaveDraft"
      >
        <n-icon size="18"> <UpToTop /> </n-icon><br />
        <n-button
          text
          type="default"
          :focusable="false"
          :loading="savingDraft"
          :disabled="busy"
        >
          中途保存
        </n-button>
      </div>
      <div class="clickable" @click="onCompleteClick">
        <n-icon size="18">
          <TaskCompleteIcon />
        </n-icon>
        <br />
        <n-button
          text
          type="default"
          :focusable="false"
          :loading="completing"
          :disabled="
            busy ||
            !workStatusLoaded ||
            workStatus.blocked ||
            workStatus.finished
          "
        >
          {{ completeLabel }}
        </n-button>
      </div>
      <div class="clickable" @click="showSwitchModal = true">
        <n-icon size="18"> <Repeat /> </n-icon><br />
        <n-button text type="default" :focusable="false">{{
          t('translate.tab.switch')
        }}</n-button>
      </div>
      <!-- <div v-if="supportsShare" class="clickable" @click="share">
        <n-icon size="18"> <Share /> </n-icon><br />
        <n-button text type="default" :focusable="false"> Share </n-button>
      </div> -->
      <div class="clickable" @click="toTop">
        <n-icon size="18"> <UpToTop /> </n-icon><br />
        <n-button text type="default" :focusable="false">{{
          t('translate.tab.top')
        }}</n-button>
      </div>
    </n-space>

    <!-- </n-button-group> -->
  </div>
</template>
<style scoped>
.input-row {
  display: flex;
  /* flex: 8; */
  align-items: center;
  text-align: left;
  min-width: 0;
}

/* .input-row > .url-input {
  flex: 5;
  height: 100%;
  font-size: medium;
} */

/* .github {
  height: 30px;
  cursor: pointer;
} */

/* .file-selector {
  appearance: none;
  background: blue;
  color: white;
  padding: 8px;
  border: none;
  border-radius: 4px;
  font-size: 1em;
  cursor: pointer;
} */

.file-selector {
  appearance: none;
  color: white;
  padding: 8px;
  /* border: none;
  border-radius: 4px;
  font-size: 1em; */
  color: black;
  cursor: pointer;
  flex: 3;
  min-width: 0;
}

.clickable {
  cursor: pointer;
}

.mode-switch {
  width: 100px;
  /* font-family: HummingStd-E, UDKakugo_SmallPr6-B, Avenir, Helvetica, Arial, sans-serif; */
}

.mirror {
  transform: rotateY(180deg);
}

/* .tab :deep(.n-tabs-nav) {
  display: None;
} */
.toolbar {
  position: fixed;
  bottom: 0;
  left: 0;
  right: 0;
  display: flex;
  justify-content: center;
  background-color: white;
  /* background: linear-gradient(to bottom, rgb(233, 245, 65), 2%, white);; */
  /* background-color: #f5f5f5; */
  padding: 10px max(10px, env(safe-area-inset-right))
    calc(10px + env(safe-area-inset-bottom))
    max(10px, env(safe-area-inset-left));
  z-index: 30;
}

.explanation {
  font-size: 0.9em;
}

@media (max-width: 720px) {
  .input-row {
    gap: 8px;
    margin-bottom: 8px;
  }

  .url-input {
    width: 100%;
  }

  .file-selector {
    width: 100%;
  }

  .toolbar {
    overflow-x: auto;
    justify-content: flex-start;
    -webkit-overflow-scrolling: touch;
  }

  .toolbar :deep(.n-space) {
    flex-wrap: nowrap !important;
  }

  .clickable {
    min-width: 58px;
    min-height: 44px;
    text-align: center;
  }
}
</style>
