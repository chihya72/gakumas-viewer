import Papa from 'papaparse'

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

export function completedVoiceEdit(row: HomeVoice, edit?: VoiceEdit): VoiceEdit {
  const current = edit || { baseJa: row.ja, baseZh: row.zh, ja: row.ja, zh: row.zh }
  if (!current.ja.trim()) throw new Error('请填写日语原文后完成校对')
  if (!current.zh.trim()) throw new Error('请填写中文译文后完成校对')
  // Completing review approves both displayed texts, including unchanged Chinese.
  return { ...current, keepChinese: true, reviewed: true }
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

export function mergeVoiceEdits(latest: HomeVoice[], edits: VoiceEdits): HomeVoice[] {
  const known = new Set(latest.map((row) => row.voiceAssetId))
  for (const id of Object.keys(edits)) {
    if (!known.has(id)) throw new Error(`语音已从总表移除：${id}`)
  }
  return latest.map((row) => {
    const edit = edits[row.voiceAssetId]
    if (!edit) return row
    if (row.ja !== edit.baseJa || row.zh !== edit.baseZh) {
      throw new Error(`这条语音已被其他操作修改：${row.voiceAssetId}。草稿已保留，请复制修改内容，刷新后对照最新原稿合并。`)
    }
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

function encodeUtf8(text: string) {
  let binary = ''
  new TextEncoder().encode(text).forEach((byte) => { binary += String.fromCharCode(byte) })
  return btoa(binary)
}

export async function saveGithubVoices(source: VoiceSource, edits: VoiceEdits, wrapper: any) {
  if (!source.github || !wrapper?.userMeta) throw new Error('请先在 viewer 登录 GitHub')
  const target = source.github
  const prefix = source.directory ? `${source.directory}/` : ''
  const headers = wrapper.headers
  const { data: ref } = await wrapper.request('GET /repos/{owner}/{repo}/git/ref/{ref}', {
    ...target, ref: `heads/${target.branch}`, _cb: Date.now(), headers,
  })
  const head = ref.object.sha
  const { data: commit } = await wrapper.request('GET /repos/{owner}/{repo}/git/commits/{commit_sha}', {
    ...target, commit_sha: head, headers,
  })
  async function json(path: string) {
    let { data } = await wrapper.request('GET /repos/{owner}/{repo}/contents/{path}', {
      ...target, path: prefix + path, ref: head, headers,
    })
    if (data.encoding !== 'base64') {
      const response = await wrapper.request('GET /repos/{owner}/{repo}/git/blobs/{file_sha}', {
        ...target, file_sha: data.sha, headers,
      })
      data = response.data
    }
    const bytes = Uint8Array.from(atob(data.content.replace(/\s/g, '')), (c) => c.charCodeAt(0))
    return JSON.parse(new TextDecoder().decode(bytes))
  }
  const rows = mergeVoiceEdits(parseVoices(await json('data/voices.json')), edits)
  const previous = rows.some((row) => !row.zh.trim()) ? await json('exports/home_voice_subtitles.json') : undefined
  const files = voiceTextFiles(rows, await json('data/subtitle_ui.json'), previous?.subtitles)
  const tree = []
  for (const file of files) {
    const { data } = await wrapper.request('POST /repos/{owner}/{repo}/git/blobs', {
      ...target, content: encodeUtf8(file.content), encoding: 'base64', headers,
    })
    tree.push({ path: prefix + file.path, mode: '100644', type: 'blob', sha: data.sha })
  }
  const { data: newTree } = await wrapper.request('POST /repos/{owner}/{repo}/git/trees', {
    ...target, base_tree: commit.tree.sha, tree, headers,
  })
  const { data: newCommit } = await wrapper.request('POST /repos/{owner}/{repo}/git/commits', {
    ...target, tree: newTree.sha, parents: [head], message: `校对气泡语音 ${Object.keys(edits).length} 条`, headers,
  })
  await wrapper.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
    ...target, ref: `heads/${target.branch}`, sha: newCommit.sha, force: false, headers,
  })
  return { rows, url: `https://github.com/${target.owner}/${target.repo}/commit/${newCommit.sha}` }
}
