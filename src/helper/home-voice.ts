import Papa from 'papaparse'
import { readBranchHead, createTextCommit, advanceBranch } from './work-git'

export const voiceScenes = {
  home: '主页', dearness: '亲密度主页', costume: '换装', schedule: '培育日程', login: '登录奖励',
} as const
export type VoiceScene = keyof typeof voiceScenes
export const sceneKeys = Object.keys(voiceScenes) as VoiceScene[]

export interface HomeVoice {
  voiceAssetId: string
  characterCode: string
  speaker: string
  acb: string
  wav: string
  ja: string
  zh: string
  scenes?: VoiceScene[]
  audio_missing?: boolean
  asr_error?: string
  asr_review?: string[]
  ja_origin?: string
  zh_origin?: string
  reviewed?: boolean
  reviewed_at?: string
  [key: string]: unknown
}
export interface VoiceEdit {
  baseJa: string
  baseZh: string
  ja: string
  zh: string
  keepChinese?: boolean
  reviewed?: boolean
  queued?: boolean
}
export type VoiceEdits = Record<string, VoiceEdit>
export interface VoiceSource {
  label: string
  key: string
  directory?: string
  load(): Promise<HomeVoice[]>
  audio(row: HomeVoice): Promise<ArrayBuffer>
  ui(): Promise<Record<string, unknown>>
  github?: { owner: string; repo: string; branch: string }
}

export function parseVoices(value: unknown): HomeVoice[] {
  if (!Array.isArray(value)) throw new Error('仓库的 data/voices.json 不是有效语音总表')
  const ids = new Set<string>()
  for (const row of value) {
    if (!row || typeof row.voiceAssetId !== 'string' || ids.has(row.voiceAssetId) ||
        typeof row.ja !== 'string' || typeof row.zh !== 'string' ||
        typeof row.acb !== 'string') throw new Error('语音总表有缺失字段或重复 ID')
    ids.add(row.voiceAssetId)
    safeAcbPath(row.acb)
  }
  return value
}

export function safeAcbPath(path: string): string {
  const normalized = path.replace(/\\/g, '/')
  if (!/^audio\/acb\/sud_vo_[a-zA-Z0-9_-]+\.acb$/.test(normalized)) {
    throw new Error(`无效 ACB 路径：${path}`)
  }
  return normalized
}

export function scenesFor(row: HomeVoice): VoiceScene[] {
  // The previous catalog only contained homepage recordings.
  if (!row.scenes) return ['home']
  return sceneKeys.filter((scene) => row.scenes?.includes(scene))
}

export function sceneProgress(rows: HomeVoice[]) {
  return (['all', ...sceneKeys] as const).map((key) => {
    const items = key === 'all' ? rows : rows.filter((row) => scenesFor(row).includes(key))
    const translated = items.filter((row) => row.zh.trim())
    return {
      key, label: key === 'all' ? '全部场景' : voiceScenes[key], total: items.length,
      translated: translated.length, reviewed: translated.filter((row) => row.reviewed).length,
      untranslated: items.length - translated.length,
    }
  })
}

export function homeVoiceStatus(row: HomeVoice) {
  if (row.audio_missing) return 'missing'
  if (!row.ja.trim() || row.asr_error) return 'asr'
  if (row.reviewed) return 'reviewed'
  if (row.asr_review?.length) return 'ai_review'
  if (!row.zh.trim()) return 'untranslated'
  return 'pending'
}

export const statusLabels = {
  all: '全部状态', untranslated: '未翻译', missing: '待音源', asr: '待识别',
  ai_review: 'AI 识别待复核', pending: '待校对', reviewed: '已校对',
}
export type VoiceFilter = keyof typeof statusLabels

export function matchesVoiceStatus(row: HomeVoice, state: VoiceFilter) {
  if (state === 'untranslated') return !row.zh.trim()
  return state === 'all' || state === homeVoiceStatus(row)
}

export function escapeVoiceNewlines(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/\n/g, '\\n')
}

export function voiceDraft(row: HomeVoice, edit?: VoiceEdit): VoiceEdit {
  return { baseJa: row.ja, baseZh: row.zh, ja: edit?.ja ?? row.ja, zh: edit?.zh ?? row.zh }
}

export function voiceConflict(row: HomeVoice | undefined, edit: VoiceEdit) {
  if (!row) return '语音已从总表移除'
  if (row.audio_missing) return '暂缺音源'
  if (row.ja !== edit.baseJa || row.zh !== edit.baseZh) return '原文或译文已被其他操作修改'
  return ''
}

export function completedVoiceEdit(row: HomeVoice, edit?: VoiceEdit): VoiceEdit {
  const current = edit || voiceDraft(row)
  const conflict = voiceConflict(row, current)
  if (conflict) throw new Error(conflict)
  if (!current.ja.trim()) throw new Error('请填写日语原文后完成校对')
  if (!current.zh.trim()) throw new Error('请填写中文译文后完成校对')
  // Completing review approves both displayed texts, including unchanged Chinese.
  return { ...current, keepChinese: true, reviewed: true }
}

export function voiceReviewQueue(byId: Map<string, HomeVoice>, edits: VoiceEdits) {
  return Object.entries(edits).map(([id, edit]) => {
    const row = byId.get(id)
    return { id, row, edit, conflict: voiceConflict(row, edit) }
  }).filter(({ edit, conflict }) => edit.queued || conflict)
}

export function nextVoiceToReview(visible: HomeVoice[], currentId: string, edits: VoiceEdits, sending: VoiceEdits) {
  const index = visible.findIndex((row) => row.voiceAssetId === currentId)
  for (let offset = 1; offset < visible.length; offset++) {
    const row = visible[(index + offset) % visible.length]
    if (!row.audio_missing && !edits[row.voiceAssetId]?.queued && !sending[row.voiceAssetId]) return row
  }
}

export function remoteVoiceSource(owner: string, repo: string, branch: string, directory = ''): VoiceSource {
  if (![owner, repo].every((part) => /^[\w.-]+$/.test(part)) || !branch.trim()) {
    throw new Error('请填写 GitHub 用户、仓库和分支')
  }
  if (directory && !/^[\w-]+$/.test(directory)) throw new Error('无效语音项目目录')
  const base = `https://raw.githubusercontent.com/${owner}/${repo}/${encodeURIComponent(branch)}`
  const prefix = directory ? `${directory}/` : ''
  async function request(path: string) {
    const response = await fetch(`${base}/${prefix}${path}?_=${Date.now()}`, { cache: 'no-store' })
    if (!response.ok) throw new Error(`读取失败（${response.status}）：${path}，请检查仓库是否已发布`)
    return response
  }
  return {
    directory, github: { owner, repo, branch }, key: `github:${owner}/${repo}/${branch}${directory ? '/' + directory : ''}`,
    label: `${owner}/${repo} @ ${branch}`,
    load: async () => parseVoices(await (await request('data/voices.json')).json()),
    ui: async () => (await request('data/subtitle_ui.json')).json(),
    audio: async (row) => (await request(safeAcbPath(row.acb))).arrayBuffer(),
  }
}

export function restoreVoiceDrafts(source: VoiceSource, storage: Pick<Storage, 'getItem' | 'setItem'>, previousSourceKey?: string): VoiceEdits {
  const key = `home-voice-drafts:${source.key}`
  const current = storage.getItem(key)
  const previous = current === null && previousSourceKey ? storage.getItem(`home-voice-drafts:${previousSourceKey}`) : null
  const text = current ?? previous ?? '{}'
  const edits = JSON.parse(text)
  // Copy once; an empty new cache must not bring completed legacy drafts back.
  if (previous !== null) storage.setItem(key, text)
  return edits
}

export function previewEdit(row: HomeVoice, edit?: VoiceEdit): HomeVoice {
  if (!edit) return row
  const updated = { ...row }
  const jaChanged = edit.ja !== edit.baseJa
  const zh = jaChanged && edit.zh === edit.baseZh && !edit.keepChinese ? '' : edit.zh
  if (jaChanged) {
    updated.ja = edit.ja
    updated.ja_origin = 'manual_viewer'
    updated.asr_error = ''
    updated.asr_review = []
  }
  if (jaChanged || zh !== edit.baseZh) {
    updated.zh = zh
    updated.zh_origin = zh ? 'manual_viewer' : ''
    delete updated.translation_model
    delete updated.zh_normalization
  }
  if (edit.reviewed !== undefined) {
    updated.reviewed = edit.reviewed
    if (edit.reviewed) updated.reviewed_at = new Date().toISOString()
    else delete updated.reviewed_at
  }
  return updated
}

export class VoiceConflictError extends Error {
  constructor(public rows: HomeVoice[], conflicts: string[]) {
    super(conflicts.length + ' 条语音需要核对，本次未提交。' + conflicts[0])
  }
}

export function mergeVoiceEdits(latest: HomeVoice[], edits: VoiceEdits): HomeVoice[] {
  const known = new Map(latest.map((row) => [row.voiceAssetId, row]))
  const conflicts: string[] = []
  for (const [id, edit] of Object.entries(edits)) {
    const reason = voiceConflict(known.get(id), edit)
    if (reason) conflicts.push(reason + '：' + id)
  }
  if (conflicts.length) throw new VoiceConflictError(latest, conflicts)
  return latest.map((row) => {
    const edit = edits[row.voiceAssetId]
    if (!edit) return row
    if (!edit.ja.trim()) throw new Error(`日语原文不能为空：${row.voiceAssetId}`)
    return previewEdit(row, edit)
  })
}

export function bilingualCsv(rows: HomeVoice[]): string {
  return '\uFEFF' + Papa.unparse({
    fields: ['voiceAssetId', 'speaker', 'ja', 'zh'],
    data: rows.map((row) => [row.voiceAssetId, row.speaker, escapeVoiceNewlines(row.ja), escapeVoiceNewlines(row.zh)]),
  }) + '\r\n'
}

export function voiceTextFiles(rows: HomeVoice[], ui: Record<string, unknown>,
  previous: { voiceAssetId: string }[] | Record<string, string> = []) {
  const stringify = (value: unknown) => JSON.stringify(value, null, 2) + '\n'
  const bilingual = rows.map(({ voiceAssetId, speaker, ja, zh }) => ({ voiceAssetId, speaker, ja, zh }))
  const files = [
    { path: 'data/voices.json', content: stringify(rows) },
    { path: 'exports/home_voice_bilingual.json', content: stringify(bilingual) },
    { path: 'exports/home_voice_bilingual.csv', content: bilingualCsv(rows) },
  ]
  const ready = rows.filter((row) => row.zh.trim())
  const ids = new Set(ready.map((row) => row.voiceAssetId))
  const existing = Array.isArray(previous) ? previous.map((s) => s.voiceAssetId) : Object.keys(previous)
  if (ready.length && existing.every((id) => ids.has(id))) {
    files.push({ path: 'exports/home_voice_subtitles.json', content: stringify({
      enabled: ui.enabled ?? true, showCueWhenMissing: ui.showCueWhenMissing ?? false,
      leftOffset: 40, minBubbleWidth: 296, bubbleWidth: 520,
      fontSize: ui.fontSize ?? 32, textPadding: [40, 40],
      subtitles: ready.map(({ voiceAssetId, zh }) => ({ voiceAssetId, text: zh })),
    }) })
  }
  return files
}

// Retain the last published text, separate from the mutable rows returned to the editor.
// The server's branch head must still match before any of these files can be reused.
const lastVoiceCommit = new WeakMap<VoiceSource, {
  sha: string
  ui: Record<string, unknown>
  catalog: string
  exports: Map<string, string>
}>()

export async function saveGithubVoices(source: VoiceSource, edits: VoiceEdits, wrapper: any) {
  if (!source.github || !wrapper?.userMeta) throw new Error('请先在 viewer 登录 GitHub')
  const count = Object.keys(edits).length
  if (!count) throw new Error('没有待提交的语音')
  const target = source.github
  const prefix = source.directory ? `${source.directory}/` : ''
  const headers = wrapper.headers
  const subtitlePath = 'exports/home_voice_subtitles.json'
  async function json(path: string, head: string) {
    let { data } = await wrapper.request('GET /repos/{owner}/{repo}/contents/{path}', {
      ...target, path: prefix + path, ref: head, headers: { ...headers, accept: 'application/vnd.github.raw+json' },
    })
    if (data instanceof ArrayBuffer || ArrayBuffer.isView(data)) data = new TextDecoder().decode(data)
    if (typeof data === 'string') data = JSON.parse(data)
    // Some proxies return a parsed JSON document, others the default Contents API envelope.
    if (data?.encoding === 'none') {
      const response = await wrapper.request('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
        ...target, file_sha: data.sha, headers,
      })
      data = response.data
    } else if (data?.encoding !== 'base64') return data
    const binary = atob(data.content.replace(/\s/g, ''))
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
    return JSON.parse(new TextDecoder().decode(bytes))
  }
  let head = await readBranchHead(wrapper, target)
  for (let attempt = 0; ; attempt++) {
    const last = lastVoiceCommit.get(source)
    const cached = last?.sha === head.sha ? last : undefined
    let subtitleError: unknown
    const [catalog, ui, previous] = cached
      ? [JSON.parse(cached.catalog), cached.ui, JSON.parse(cached.exports.get(subtitlePath)!)]
      : await Promise.all([
          json('data/voices.json', head.sha),
          json('data/subtitle_ui.json', head.sha),
          json(subtitlePath, head.sha).catch((error) => { subtitleError = error }),
        ])
    const rows = mergeVoiceEdits(parseVoices(catalog), edits)
    const partial = rows.some((row) => !row.zh.trim())
    // A complete catalog can regenerate the subtitles even if the previous file is absent.
    if (partial && !previous?.subtitles) throw subtitleError || new Error('无法读取现有字幕，已停止提交')
    const [voices, ...outputs] = voiceTextFiles(rows, ui, partial ? previous.subtitles : undefined)
    const { data: blob } = await wrapper.request('POST /repos/{owner}/{repo}/git/blobs', {
      owner: target.owner, repo: target.repo, content: voices.content, encoding: 'utf-8', headers,
    })
    const entries = [
      { path: prefix + voices.path, sha: blob.sha },
      ...outputs.filter((file) => cached?.exports.get(file.path) !== file.content)
        .map((file) => ({ path: prefix + file.path, content: file.content })),
    ]
    const sha = await createTextCommit(wrapper, target, head, entries, `校对气泡语音 ${count} 条`)
    try {
      await advanceBranch(wrapper, target, sha)
    } catch (error: any) {
      const status = error?.status ?? error?.response?.status
      if (attempt || (status !== 409 && status !== 422)) throw error
      // A moved branch can include new translations. Re-merge and regenerate all exports once.
      const latest = await readBranchHead(wrapper, target)
      if (latest.sha === head.sha) throw error
      head = latest
      continue
    }
    const exports = new Map(outputs.map((file) => [file.path, file.content]))
    if (exports.has(subtitlePath)) lastVoiceCommit.set(source, { sha, ui, catalog: voices.content, exports })
    else lastVoiceCommit.delete(source)
    return { rows, url: `https://github.com/${target.owner}/${target.repo}/commit/${sha}` }
  }
}
