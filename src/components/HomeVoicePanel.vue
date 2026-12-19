<script setup lang="ts">
import { ref, shallowRef, computed, watch, nextTick, onMounted, onBeforeUnmount, onDeactivated } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import PushHeader from './translate/push/PushHeader.vue'
import VoiceScenePreview from './VoiceScenePreview.vue'
import { store } from '../store'
import { decodeHomeVoice } from '../helper/home-voice-player'
import { WORK_OWNER, WORK_REPO, WORK_BRANCH } from '../helper/workflow'
import {
  remoteVoiceSource, parseVoices, previewEdit, homeVoiceStatus, escapeVoiceNewlines,
  completedVoiceEdit, saveGithubVoices, restoreVoiceDrafts,
  voiceDraft, voiceConflict, VoiceConflictError, nextVoiceToReview, voiceReviewQueue,
  scenesFor, sceneProgress, sceneKeys, voiceScenes, matchesVoiceStatus, statusLabels,
  type HomeVoice, type VoiceEdits, type VoiceSource, type VoiceScene, type VoiceFilter,
} from '../helper/home-voice'

const route = useRoute()
const router = useRouter()
const rows = shallowRef<HomeVoice[]>([])
const source = shallowRef<VoiceSource>()
const edits = shallowRef<VoiceEdits>({})
const sending = shallowRef<VoiceEdits>({})
const sendingCount = computed(() => Object.keys(sending.value).length)
const showQueue = ref(false)
const cacheError = ref('')
const selectedId = ref(String(route.query.id || ''))
const search = ref('')
const character = ref('')
const scene = ref<VoiceScene | 'all'>(sceneKeys.find((key) => key === route.query.scene) || 'all')
const state = ref<VoiceFilter>(Object.keys(statusLabels).find((key) => key === route.query.status) as VoiceFilter
  || (selectedId.value ? 'all' : 'untranslated'))
const stats = computed(() => sceneProgress(rows.value))
const progress = computed(() => stats.value.find((group) => group.key === scene.value)!)
const list = ref<HTMLElement>()
const editor = ref<HTMLElement>()
const reviewReasons: Record<string, string> = {
  no_japanese_kana: '识别稿不含日语假名，请试听确认',
  laughter_only: '仅识别到笑声，请试听确认',
}
const page = ref(1)
const pageSize = 25
const busy = ref(false)
const error = ref('')
const notice = ref('')
const commitUrl = ref('')
const audio = ref<HTMLAudioElement>()
const audioUrl = ref('')
const decoding = ref(false)
let playbackEpoch = 0
let decodeController: AbortController | undefined

const byId = computed(() => new Map(rows.value.map((row) => [row.voiceAssetId, row])))
const selected = computed(() => byId.value.get(selectedId.value))
const queueItems = computed(() => voiceReviewQueue(byId.value, edits.value))
const ready = computed(() => queueItems.value.filter((item) => !item.conflict))
const conflictCount = computed(() => queueItems.value.length - ready.value.length)
const characters = computed(() => [...new Map(rows.value.map((row) => [row.characterCode, row.speaker])).entries()]
  .sort(([a], [b]) => a.localeCompare(b)))
const previewScene = ref<VoiceScene>('home')
const visible = computed(() => {
  const query = search.value.trim().toLowerCase()
  return rows.value.filter((row) => {
    if (scene.value !== 'all' && !scenesFor(row).includes(scene.value)) return false
    if (character.value && row.characterCode !== character.value) return false
    if (!matchesVoiceStatus(row, state.value)) return false
    if (!query) return true
    const draft = edits.value[row.voiceAssetId]
    return [row.voiceAssetId, row.characterCode, row.speaker, row.ja, row.zh, draft?.ja, draft?.zh]
      .join(' ').toLowerCase().includes(query)
  })
})
const pageCount = computed(() => Math.max(1, Math.ceil(visible.value.length / pageSize)))
const paged = computed(() => visible.value.slice((Math.min(page.value, pageCount.value) - 1) * pageSize, Math.min(page.value, pageCount.value) * pageSize))
const currentEdit = computed(() => selected.value && edits.value[selected.value.voiceAssetId])
const currentConflict = computed(() => currentEdit.value && voiceConflict(selected.value, currentEdit.value))
const readOnly = computed(() => busy.value || selected.value?.audio_missing || !!sending.value[selectedId.value])
const jaText = computed({ get: () => currentEdit.value?.ja ?? selected.value?.ja ?? '', set: (value: string) => updateEdit({ ja: value }) })
const zhText = computed({ get: () => currentEdit.value?.zh ?? selected.value?.zh ?? '', set: (value: string) => updateEdit({ zh: value }) })

function cacheDrafts() {
  if (!source.value) return
  try {
    localStorage.setItem('home-voice-drafts:' + source.value.key, JSON.stringify(edits.value))
    cacheError.value = ''
  } catch { cacheError.value = '浏览器无法保存草稿和待提交清单。关闭页面前请先提交或复制修改内容。' }
}
function updateEdit(patch: Partial<Pick<VoiceEdits[string], 'ja' | 'zh'>>) {
  const row = selected.value
  if (!row || readOnly.value) return
  const current = currentEdit.value || voiceDraft(row)
  // An edit after approval needs another explicit confirmation before batching.
  edits.value = { ...edits.value, [row.voiceAssetId]: { ...current, ...patch, queued: false } }
  cacheDrafts()
  if (current.queued) notice.value = '本条已改回草稿，修改完成后请重新加入待提交。'
}
function resetFilters() {
  page.value = 1
  if (list.value) list.value.scrollTop = 0
  if (route.path === '/home-voice') router.replace({ path: route.path, query: { scene: scene.value, status: state.value } })
}
function clearFilters() {
  search.value = character.value = ''
  scene.value = state.value = 'all'
  resetFilters()
}
function stopAudio() {
  playbackEpoch++
  decodeController?.abort()
  audio.value?.pause()
  audio.value?.removeAttribute('src')
  audio.value?.load()
  if (audioUrl.value) URL.revokeObjectURL(audioUrl.value)
  audioUrl.value = ''
  decoding.value = false
}
function select(row: HomeVoice, updateUrl = true) {
  stopAudio()
  selectedId.value = row.voiceAssetId
  if (updateUrl && route.path === '/home-voice') router.replace({ path: route.path, query: { id: row.voiceAssetId, scene: scene.value, status: state.value } })
}
function openEditor(row: HomeVoice) {
  select(row)
  if (window.matchMedia('(max-width: 800px)').matches) {
    nextTick(() => editor.value?.scrollIntoView({ block: 'start' }))
  }
}
watch([selected, scene], ([row, group]) => {
  if (row) previewScene.value = group !== 'all' && scenesFor(row).includes(group) ? group : scenesFor(row)[0]
})
watch(paged, (items) => {
  if (page.value > pageCount.value) page.value = pageCount.value
  if (items.some((row) => row.voiceAssetId === selectedId.value)) return
  if (items.length) select(items[0], false)
  else { stopAudio(); selectedId.value = '' }
  if (list.value) list.value.scrollTop = 0
})
function locate(id: string) {
  const index = visible.value.findIndex((row) => row.voiceAssetId === id)
  const position = Math.max(0, index)
  page.value = Math.floor(position / pageSize) + 1
  selectedId.value = visible.value[position]?.voiceAssetId || ''
  nextTick(() => {
    const active = list.value?.querySelector('.active')
    if (active && list.value) list.value.scrollTop += active.getBoundingClientRect().top - list.value.getBoundingClientRect().top
  })
}
watch(() => route.query.id, (id) => {
  if (route.path === '/home-voice' && id && String(id) !== selectedId.value) {
    stopAudio()
    locate(String(id))
  }
})
async function openSource(next: VoiceSource) {
  busy.value = true; error.value = ''; notice.value = ''; commitUrl.value = ''
  try {
    const loaded = await next.load()
    stopAudio()
    rows.value = loaded; source.value = next; page.value = 1
    edits.value = restoreVoiceDrafts(next, localStorage,
      next.directory === 'home-voice' && next.key.startsWith('github:')
        ? 'github:chihya72/Gakumas-Home-Voice-Translate/main' : undefined)
    if (!visible.value.length && !route.query.status && !route.query.scene) state.value = 'all'
    locate(selectedId.value)
  } catch (e: any) { error.value = e.message || String(e) }
  finally { busy.value = false }
}
async function play() {
  if (!selected.value || selected.value.audio_missing || !source.value) return
  stopAudio()
  const epoch = playbackEpoch
  decodeController = new AbortController()
  decoding.value = true; error.value = ''
  try {
    const buffer = await source.value.audio(selected.value)
    if (epoch !== playbackEpoch) return
    const blob = await decodeHomeVoice(buffer, decodeController.signal)
    if (epoch !== playbackEpoch) return
    audioUrl.value = URL.createObjectURL(blob)
    if (audio.value) {
      audio.value.src = audioUrl.value
      await audio.value.play()
    }
  } catch (e: any) {
    if (e.name !== 'AbortError' && epoch === playbackEpoch) error.value = e.message || String(e)
  } finally { if (epoch === playbackEpoch) decoding.value = false }
}
function queueCurrent(event?: KeyboardEvent) {
  const row = selected.value
  if (!row || readOnly.value || currentEdit.value?.queued || event?.isComposing || event?.repeat) return
  try {
    const edit = completedVoiceEdit(row, currentEdit.value)
    edits.value = { ...edits.value, [row.voiceAssetId]: { ...voiceDraft(row, edit), queued: true } }
    cacheDrafts()
    error.value = ''
    const next = nextVoiceToReview(visible.value, row.voiceAssetId, edits.value, sending.value)
    if (next) {
      select(next)
      locate(next.voiceAssetId)
    }
    notice.value = next ? '已加入待提交，已切换到下一条。' : '当前筛选下已没有可加入的语音，可以批量提交了。'
  } catch (e: any) { error.value = e.message || String(e) }
}
function unqueue(id: string) {
  const edit = edits.value[id]
  if (!edit?.queued || sending.value[id]) return
  const remaining = { ...edits.value }
  if (edit.ja === edit.baseJa && edit.zh === edit.baseZh) delete remaining[id]
  else remaining[id] = { ...edit, queued: false }
  edits.value = remaining
  cacheDrafts()
  notice.value = '已移出待提交，修改过的文本保留为草稿。'
}
function inspectQueued(id: string) {
  const row = byId.value.get(id)
  if (!row) return
  if (!visible.value.includes(row)) clearFilters()
  select(row)
  locate(row.voiceAssetId)
  nextTick(() => editor.value?.scrollIntoView({ block: 'start' }))
}
function discardDraft(id: string) {
  if (sending.value[id] || !window.confirm('确定放弃这条语音的本地草稿？\n' + id)) return
  const remaining = { ...edits.value }
  delete remaining[id]
  edits.value = remaining
  cacheDrafts()
  error.value = ''
  notice.value = '已放弃本条草稿。'
}
function keepDraft() {
  const row = selected.value
  if (!row || !currentConflict.value || readOnly.value) return
  edits.value = { ...edits.value, [row.voiceAssetId]: voiceDraft(row, currentEdit.value) }
  cacheDrafts()
  error.value = ''
  notice.value = '已保留编辑框中的内容，请确认后重新加入待提交。'
}

function refreshRows(latest: HomeVoice[]) {
  const index = visible.value.findIndex((row) => row.voiceAssetId === selectedId.value)
  rows.value = latest
  const current = visible.value.find((row) => row.voiceAssetId === selectedId.value)
  const next = current || visible.value[Math.max(0, Math.min(index, visible.value.length - 1))]
  if (!next) resetFilters()
  else {
    if (!current) select(next)
    locate(next.voiceAssetId)
  }
}
function submitBatch() {
  return submit(ready.value.map(({ id }) => id))
}
function submitCurrent() {
  return submit([selectedId.value])
}
async function submit(ids: string[]) {
  if (!source.value || busy.value || sendingCount.value || !ids.length) return
  error.value = ''; notice.value = ''; commitUrl.value = ''
  try {
    const batch: VoiceEdits = {}
    for (const id of ids) {
      const row = byId.value.get(id)
      if (!row) throw new Error('语音已从总表移除：' + id)
      batch[id] = completedVoiceEdit(row, edits.value[id])
    }
    // Only these IDs are read-only while the request is running.
    sending.value = batch
    const result = await saveGithubVoices(source.value, batch, store.octokitWrapper)
    const remaining = { ...edits.value }
    for (const id of ids) delete remaining[id]
    edits.value = remaining
    cacheDrafts()
    refreshRows(result.rows)
    commitUrl.value = result.url
    notice.value = '已将 ' + ids.length + ' 条语音提交到 GitHub。'
  } catch (e: any) {
    if (e instanceof VoiceConflictError) {
      // A one-off review of unchanged text may have had no local draft.
      const row = byId.value.get(ids[0])
      if (ids.length === 1 && row && !edits.value[ids[0]]) {
        edits.value = { ...edits.value, [ids[0]]: voiceDraft(row) }
        cacheDrafts()
      }
      refreshRows(e.rows)
      showQueue.value = true
    }
    error.value = e.message || String(e)
  } finally { sending.value = {} }
}
onMounted(async () => {
  const next = remoteVoiceSource(WORK_OWNER, WORK_REPO, WORK_BRANCH, 'home-voice')
  if (import.meta.env.DEV && import.meta.env.VITE_HOME_VOICE_LOCAL_PREVIEW === '1') {
    // Explicit development fixture only; published builds always use the fixed GitHub source.
    const base = '/home-voice-local/'
    async function request(path: string) {
      const response = await fetch(base + path, { cache: 'no-store' })
      if (!response.ok) throw new Error('开发预览数据不可用')
      return response
    }
    await openSource({ ...next, key: 'dev:home-voice',
      load: async () => parseVoices(await (await request('data/voices.json')).json()),
      ui: async () => (await request('data/subtitle_ui.json')).json(),
      audio: async (row) => (await request(row.acb.replace(/\\/g, '/'))).arrayBuffer(),
    })
  } else {
    await openSource(next)
  }
})
onDeactivated(stopAudio)
onBeforeUnmount(stopAudio)
</script>

<template>
  <section class="voice-page">
    <push-header title="气泡语音校对" />
    <nav v-if="rows.length" class="scenes" aria-label="按场景筛选">
      <button v-for="group in stats" :key="group.key" :aria-pressed="scene === group.key"
        @click="scene = group.key; resetFilters()">
        <span>{{ group.label }} <b>{{ group.total }}</b></span>
        <span class="meter" aria-hidden="true">
          <i :style="{ width: (group.translated / (group.total || 1) * 100) + '%' }" />
          <i :style="{ width: (group.reviewed / (group.total || 1) * 100) + '%' }" />
        </span>
        <small>未译 {{ group.untranslated }} · 已校 {{ group.reviewed }}</small>
      </button>
    </nav>
    <div v-if="rows.length" class="summary">
      <span>{{ progress.label }} · 已译 {{ progress.translated }} / {{ progress.total }} · 已校对 {{ progress.reviewed }}</span>
      <span class="hint">共用语音可属于多个场景，全部场景按 ID 去重</span>
    </div>
    <p v-if="!rows.length && error" role="alert" class="error">{{ error }}</p>
    <div v-if="rows.length" class="workspace">
      <aside class="voice-list">
        <div class="filters">
          <label>搜索语音<input v-model="search" type="search" placeholder="语音 ID、角色或日中台词" @input="resetFilters" /></label>
          <div class="filter-row">
            <label>角色<select v-model="character" @change="resetFilters"><option value="">全部角色</option><option v-for="[code, name] in characters" :key="code" :value="code">{{ name || code }}</option></select></label>
            <label>状态<select v-model="state" @change="resetFilters"><option v-for="(label, key) in statusLabels" :key="key" :value="key">{{ label }}</option></select></label>
          </div>
          <div class="match-count"><span class="hint" role="status">匹配 {{ visible.length }} / {{ progress.total }} 条</span>
            <button class="link" @click="clearFilters">清除筛选</button>
          </div>
          <span v-if="state === 'untranslated'" class="hint">包含待音源、待识别和待复核的未译语音</span>
        </div>
        <div ref="list" class="list-items" aria-label="语音列表">
          <button v-for="row in paged" :key="row.voiceAssetId" :class="{ active: row.voiceAssetId === selectedId }" :aria-pressed="row.voiceAssetId === selectedId" @click="openEditor(row)">
            <span class="row-heading">{{ row.speaker || row.characterCode }} <small>{{ statusLabels[homeVoiceStatus(row)] }}</small>
              <small v-if="sending[row.voiceAssetId]">提交中</small>
              <small v-else-if="edits[row.voiceAssetId] && voiceConflict(row, edits[row.voiceAssetId])">需核对</small>
              <small v-else-if="edits[row.voiceAssetId]?.queued" class="queued">待提交</small>
              <small v-else-if="edits[row.voiceAssetId]">有草稿</small>
            </span>
            <span class="scene-label">{{ scenesFor(row).map((key) => voiceScenes[key]).join(' · ') }}</span>
            <span class="voice-id">{{ row.voiceAssetId }}</span>
            <span class="preview">{{ previewEdit(row, edits[row.voiceAssetId]).ja || (row.audio_missing ? '等待音频上线' : '待识别') }}</span>
          </button>
        </div>
        <div v-if="visible.length" class="pagination"><button :disabled="page <= 1" @click="page--">上一页</button><span>{{ Math.min(page, pageCount) }} / {{ pageCount }}</span><button :disabled="page >= pageCount" @click="page++">下一页</button></div>
      </aside>
      <article ref="editor" class="editor">
        <template v-if="selected">
          <div class="editor-title">
            <h2>{{ selected.speaker || selected.characterCode }} <span>{{ statusLabels[homeVoiceStatus(selected)] }}</span></h2>
            <div class="scene-picker" aria-label="气泡示意场景">
              <button v-for="key in scenesFor(selected)" :key="key" :aria-pressed="previewScene === key" @click="previewScene = key">{{ voiceScenes[key] }}</button>
            </div>
          </div>
          <p class="voice-id selected-id">{{ selected.voiceAssetId }}</p>
          <p v-if="selected.audio_missing" class="notice">主表已有引用，资源清单暂缺同名音频。下次收录时会自动检查。</p>
          <div v-else class="player">
            <button :disabled="decoding" @click="play">{{ decoding ? '解析 ACB…' : '播放 / 重播' }}</button>
            <button :disabled="!audioUrl && !decoding" @click="stopAudio">停止</button>
            <audio ref="audio" controls preload="none" aria-label="语音播放器" />
          </div>
          <p v-if="selected.asr_error || selected.asr_review?.length" class="hint">识别提示　{{ selected.asr_error || selected.asr_review?.map((reason) => reviewReasons[reason] || reason).join('、') }}</p>
          <div v-if="currentConflict && !selected.audio_missing" class="conflict">
            <strong>仓库内容已更新，请对照下方草稿</strong>
            <p lang="ja">{{ selected.ja || '（日文为空）' }}</p>
            <p lang="zh-CN">{{ selected.zh || '（中文为空）' }}</p>
            <div class="controls">
              <button @click="keepDraft">保留编辑框内容，重新校对</button>
              <button @click="discardDraft(selectedId)">放弃本条草稿，采用仓库版</button>
            </div>
          </div>
          <div class="edit-grid" @keydown.ctrl.enter.exact.prevent="queueCurrent($event)" @keydown.meta.enter.exact.prevent="queueCurrent($event)">
            <div class="fields">
              <label class="text-field">日语原文<textarea v-model="jaText" :disabled="readOnly" lang="ja" rows="5" spellcheck="false" /></label>
              <label class="text-field">简体中文<textarea v-model="zhText" :disabled="readOnly" placeholder="填写译文后可预览中文气泡" lang="zh-CN" rows="5" spellcheck="false" /></label>
            </div>
            <voice-scene-preview :scene="previewScene" :ja="jaText" :zh="zhText" />
          </div>
          <details class="original"><summary>查看本次载入的原稿</summary><p lang="ja">{{ escapeVoiceNewlines(selected.ja) }}</p><p lang="zh-CN">{{ escapeVoiceNewlines(selected.zh) }}</p></details>
        </template>
        <div v-else class="empty">当前条件下没有语音。<button class="link" @click="clearFilters">查看全部</button></div>
        <div class="actions controls">
          <template v-if="selected">
            <button v-if="currentEdit?.queued" :disabled="readOnly" @click="unqueue(selectedId)">移出待提交</button>
            <button v-else class="primary" :disabled="readOnly || !!currentConflict" aria-keyshortcuts="Control+Enter Meta+Enter" @click="queueCurrent()">加入待提交并下一条</button>
            <button class="link" :disabled="readOnly || !!currentConflict || !!sendingCount" @click="submitCurrent">仅提交本条</button>
          </template>
          <div class="batch controls">
            <button v-if="queueItems.length" :aria-expanded="showQueue" aria-controls="voice-queue" @click="showQueue = !showQueue">{{ showQueue ? '收起清单' : '查看清单' }}</button>
            <button class="primary" :disabled="!!sendingCount || !ready.length" @click="submitBatch">
              {{ sendingCount ? '正在提交 ' + sendingCount + ' 条…' : '批量提交（' + ready.length + '）' }}
            </button>
          </div>
        </div>
        <p class="hint">按 Ctrl + Enter 加入并切到下一条。草稿和清单保存在本浏览器。批量提交包含所有筛选条件下已加入的语音。</p>
        <p v-if="cacheError" role="alert" class="error">{{ cacheError }}</p>
        <p v-if="error" role="alert" class="error">{{ error }}</p>
        <p v-if="notice || commitUrl" role="status" class="notice">{{ notice }} <a v-if="commitUrl" :href="commitUrl" target="_blank" rel="noopener">查看上次提交</a></p>
        <p v-if="conflictCount" class="conflict">{{ conflictCount }} 条草稿需要核对，已从批量提交中排除。可在清单中查看，其他条目可先提交。</p>
        <ul v-if="showQueue && queueItems.length" id="voice-queue" aria-label="待提交与需核对的语音">
          <li v-for="item in queueItems" :key="item.id">
            <div>
              <span class="voice-id">{{ item.id }}</span>
              <strong v-if="item.conflict">{{ item.conflict }}</strong>
              <span v-if="!item.row">{{ item.edit.ja }}</span>
              <span>{{ item.edit.zh }}</span>
            </div>
            <button v-if="item.row" @click="inspectQueued(item.id)">{{ item.conflict ? '核对' : '查看' }}</button>
            <button v-if="!item.row || item.row.audio_missing" @click="discardDraft(item.id)">放弃草稿</button>
            <button v-else-if="!item.conflict" :disabled="!!sending[item.id]" @click="unqueue(item.id)">移出</button>
          </li>
        </ul>
      </article>
    </div>
    <div v-else-if="!busy" class="empty">暂未读取到语音数据。</div>
    <p v-if="busy && !rows.length" role="status">正在读取语音总表…</p>
  </section>
</template>

<style scoped>
.voice-page { --voice-ink: #0f172a; --voice-muted: #475569; --voice-border: #cbd5e1; --voice-primary: #075985; color: var(--voice-ink); }
.filter-row, .pagination, .editor-title, .player, .controls { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
button, input, select, textarea { font: inherit; }
button { margin: 0; min-height: 44px; border: 1px solid var(--voice-border); border-radius: 6px; padding: 8px 12px; background: #fff; color: var(--voice-ink); cursor: pointer; }
button:hover { background: #f0f9ff; }
button:disabled { opacity: .55; cursor: default; }
button.primary { color: #fff; background: var(--voice-primary); border-color: var(--voice-primary); }
button:focus-visible, input:focus-visible, textarea:focus-visible, select:focus-visible, summary:focus-visible { outline: 3px solid #0284c7; outline-offset: 2px; }
label { display: flex; flex-direction: column; gap: 6px; font-size: 14px; }
input, select, textarea { width: 100%; box-sizing: border-box; padding: 10px; border: 1px solid var(--voice-border); border-radius: 6px; color: var(--voice-ink); background: #fff; min-height: 44px; }
summary { cursor: pointer; min-height: 44px; line-height: 44px; }
.hint { color: var(--voice-muted); font-size: 13px; line-height: 1.6; }
.scenes { display: grid; grid-template-columns: repeat(6, minmax(0, 1fr)); gap: 8px; margin-top: 16px; font-variant-numeric: tabular-nums; }
.scenes button { display: grid; text-align: left; gap: 8px; padding: 14px; font-size: 14px; }
.scenes button > span:first-child, .summary, .match-count { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 4px; }
.scenes button[aria-pressed="true"], .scene-picker button[aria-pressed="true"] { border-color: var(--voice-primary); background: #f0f9ff; box-shadow: inset 0 0 0 1px var(--voice-primary); color: var(--voice-primary); }
.meter { display: block; position: relative; height: 5px; border-radius: 4px; background: #e2e8f0; overflow: hidden; }
.meter i { position: absolute; inset: 0; background: #38bdf8; }
.meter i + i { background: var(--voice-primary); }
.scenes small, .scene-label { color: var(--voice-muted); font-size: 12px; }
.summary { margin: 12px 0; font-size: 14px; color: var(--voice-primary); }
.scene-picker { display: flex; gap: 8px; flex-wrap: wrap; }
.scene-picker button { font-size: 14px; }
.link { border: none; background: transparent; color: var(--voice-primary); font-size: 14px; }
.edit-grid { display: grid; grid-template-columns: minmax(0, 1fr) 236px; gap: 18px; margin-bottom: 16px; }
.fields { display: flex; flex-direction: column; gap: 16px; }
.error, .notice { padding: 12px; border-radius: 6px; overflow-wrap: anywhere; }
.error { color: #991b1b; background: #fef2f2; }
.notice { color: #075985; background: #f0f9ff; }
.workspace { display: grid; grid-template-columns: 340px minmax(0, 1fr); gap: 16px; align-items: stretch; margin-top: 16px; }
.voice-list, .editor { min-width: 0; box-sizing: border-box; background: #fff; border: 1px solid var(--voice-border); border-radius: 8px; }
.voice-list { display: flex; flex-direction: column; }
.filters { display: grid; gap: 12px; padding: 16px; border-bottom: 1px solid var(--voice-border); }
.filter-row label { flex: 1; min-width: 0; }
.list-items { max-height: 590px; min-width: 0; overflow-y: auto; overflow-x: hidden; }
.list-items button { display: grid; grid-template-columns: minmax(0, 1fr); gap: 6px; width: 100%; min-width: 0; box-sizing: border-box; margin: 0; text-align: left; border: 0; border-bottom: 1px solid #e2e8f0; border-radius: 0; padding: 12px 16px; }
.list-items button.active { background: #e0f2fe; box-shadow: inset 3px 0 var(--voice-primary); }
.row-heading { font-weight: 600; }
.row-heading small { margin-left: 8px; font-weight: 400; color: var(--voice-primary); }
.row-heading .queued { color: #166534; font-weight: 600; }
.voice-id { font-family: monospace; font-size: 12px; overflow-wrap: anywhere; color: var(--voice-muted); }
.preview { min-width: 0; font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.pagination { margin-top: auto; padding: 12px; justify-content: space-between; font-size: 13px; }
.editor { display: flex; flex-direction: column; padding: 20px; scroll-margin-top: 90px; }
.editor-title { justify-content: space-between; }
h2 { margin: 0; font-size: 22px; }
h2 span { font-size: 14px; font-weight: 400; color: var(--voice-muted); }
.selected-id { margin: 8px 0 16px; }
.player { margin-bottom: 20px; }
audio { flex: 1; min-width: 200px; width: 100%; height: 44px; }
.text-field { flex: 1; font-weight: 600; }
.text-field textarea { flex: 1; }
textarea { font-size: 16px; font-weight: 400; line-height: 1.75; resize: vertical; }
.original { margin-bottom: 16px; }
.original p { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.75; }
.actions { border-top: 1px solid var(--voice-border); padding-top: 16px; margin-top: auto; }
.batch { margin-left: auto; }
.conflict { background: #fffbeb; color: #854d0e; padding: 12px; border-radius: 6px; margin-bottom: 12px; }
.conflict p { white-space: pre-wrap; overflow-wrap: anywhere; }
#voice-queue { list-style: none; margin: 0; padding: 0; max-height: 320px; overflow-y: auto; }
#voice-queue li { display: flex; gap: 8px; align-items: center; border-top: 1px solid var(--voice-border); padding: 8px 0; font-size: 14px; }
#voice-queue li div { display: grid; gap: 4px; flex: 1; overflow-wrap: anywhere; min-width: 0; }
#voice-queue strong { color: #854d0e; }
.empty { padding: 40px 24px; text-align: center; border: 1px dashed var(--voice-border); border-radius: 8px; line-height: 1.8; }
@media (max-width: 1040px) {
  .scenes { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .scenes button { padding: 10px; gap: 6px; }
  .workspace { grid-template-columns: 300px minmax(0, 1fr); }
}
@media (max-width: 960px) { .edit-grid { grid-template-columns: 1fr; } }
@media (max-width: 800px) {
  .workspace { grid-template-columns: 1fr; }
  .list-items { max-height: 240px; }
  .editor { padding: 14px; scroll-margin-top: 132px; }
  .batch { width: 100%; margin: 0; }
  .controls .primary { flex: 1; }
  .filters { padding: 12px; gap: 6px; }
  label { font-size: 16px; }
  .scenes button { padding: 8px; font-size: 13px; }
  .scenes small { display: none; }
  .scenes button > span:first-child { align-items: start; flex-direction: column; gap: 0; }
  .summary { margin: 8px 0; }
}
</style>
