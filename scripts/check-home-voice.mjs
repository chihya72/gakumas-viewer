import assert from 'node:assert/strict'
import { build } from 'esbuild'

const compiled = await build({ entryPoints: ['src/helper/home-voice.ts'], bundle: true, write: false, format: 'esm', platform: 'node' })
const api = await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'))
const id = 'sud_vo_system_amao_home_cmmn-03'
const row = { voiceAssetId: id, characterCode: 'amao', speaker: '麻央', acb: `audio\\acb\\${id}.acb`, wav: `audio\\wav\\${id}.wav`, ja: '一行目\n二行目', zh: '第一行\n第二行', translation_model: 'machine' }
const edit = { baseJa: row.ja, baseZh: row.zh, ja: '校正\n原文', zh: row.zh }
assert.equal(api.previewEdit(row, edit).zh, '')
assert.equal(api.previewEdit(row, { ...edit, keepChinese: true }).zh, row.zh)
assert.equal(api.previewEdit(row, { ...edit, zh: '新译文' }).zh, '新译文')
assert.equal(api.previewEdit(row, edit).ja_origin, 'manual_viewer')
assert.equal(api.previewEdit(row, edit).translation_model, undefined)
assert.equal(api.previewEdit({ ...row, reviewed: true }, { ...edit, reviewed: false }).reviewed, false)
assert.throws(() => api.mergeVoiceEdits([{ ...row, zh: '别人的修改' }], { [id]: edit }), /其他操作/)
assert.throws(() => api.mergeVoiceEdits([row], { removed: edit }), /移除/)
assert.throws(() => api.mergeVoiceEdits([row], { [id]: { ...edit, ja: ' ' } }), /不能为空/)
assert.throws(() => api.safeAcbPath('audio/acb/../wav/secret.wav'), /无效/)
assert.equal(api.homeVoiceStatus(row), 'pending')
assert.equal(api.homeVoiceStatus({ ...row, zh: '' }), 'untranslated')
assert.equal(api.homeVoiceStatus({ ...row, ja: '' }), 'asr')
assert.equal(api.homeVoiceStatus({ ...row, asr_error: '识别失败' }), 'asr')
const waiting = { ...row, voiceAssetId: 'unavailable', scenes: ['schedule'], ja: '', zh: '', audio_missing: true }
const unresolved = { ...row, voiceAssetId: 'unresolved', zh: ' ', asr_review: ['laughter_only'], scenes: ['costume'] }
const shared = { ...row, scenes: ['home', 'dearness'], reviewed: true }
assert.deepEqual(api.scenesFor(row), ['home'])
assert.equal(api.homeVoiceStatus(waiting), 'missing')
assert.equal(api.matchesVoiceStatus(waiting, 'untranslated'), true)
assert.equal(api.matchesVoiceStatus(unresolved, 'untranslated'), true)
assert.equal(api.matchesVoiceStatus(unresolved, 'ai_review'), true)
assert.equal(api.matchesVoiceStatus(shared, 'untranslated'), false)
const stats = api.sceneProgress([shared, waiting, unresolved])
assert.deepEqual(stats.map((s) => [s.total, s.translated, s.reviewed, s.untranslated]),
  [[3, 1, 1, 2], [1, 1, 1, 0], [1, 1, 1, 0], [1, 0, 0, 1], [1, 0, 0, 1], [0, 0, 0, 0]])
assert.equal(api.homeVoiceStatus({ ...row, asr_review: ['no_japanese_kana'] }), 'ai_review')
assert.equal(api.homeVoiceStatus({ ...row, asr_review: ['no_japanese_kana'], reviewed: true }), 'reviewed')
assert.equal(api.escapeVoiceNewlines('一行目\r\n二行目\r三行目\n四行目'), '一行目\\n二行目\\n三行目\\n四行目')
const unchangedReview = api.completedVoiceEdit(row)
assert.equal(unchangedReview.reviewed, true)
assert.equal(api.mergeVoiceEdits([row], { [id]: unchangedReview })[0].zh, row.zh)
const correctedReview = api.completedVoiceEdit(row, edit)
assert.equal(api.mergeVoiceEdits([row], { [id]: correctedReview })[0].zh, row.zh)
assert.throws(() => api.completedVoiceEdit({ ...row, ja: ' ' }), /日语原文/)
assert.throws(() => api.completedVoiceEdit(row, { ...edit, zh: '' }), /中文译文/)
const csv = api.bilingualCsv([row])
assert.equal(csv.trimEnd().split(/\r?\n/).length, 2)
assert.ok(csv.includes('一行目\\n二行目'))
const ui = { enabled: true, screenRect: [0.61, 0.687, 0.38, 0.094], fontSize: 32, textPadding: [64, 64] }
const subtitleUi = { enabled: true, showCueWhenMissing: false, leftOffset: 40, minBubbleWidth: 296, bubbleWidth: 520, fontSize: 32, textPadding: [40, 40] }
const files = api.voiceTextFiles([row], ui)
assert.equal(files.length, 4)
assert.ok(files.every((file) => !/\.(wav|acb)$/.test(file.path)))
assert.deepEqual(JSON.parse(files[3].content), { ...subtitleUi, subtitles: [{ voiceAssetId: id, text: row.zh }] })
assert.deepEqual(JSON.parse(api.voiceTextFiles([row], {})[3].content), { ...subtitleUi, subtitles: [{ voiceAssetId: id, text: row.zh }] })
assert.deepEqual(ui.textPadding, [64, 64])
assert.deepEqual(ui.screenRect, [0.61, 0.687, 0.38, 0.094])
assert.equal(api.voiceTextFiles([{ ...row, zh: '' }], {}).length, 3)
const partial = api.voiceTextFiles([shared, waiting, unresolved], {}, [{ voiceAssetId: id }])
assert.deepEqual(JSON.parse(partial[3].content).subtitles, [{ voiceAssetId: id, text: row.zh }])
assert.deepEqual(JSON.parse(partial[0].content), [shared, waiting, unresolved])
assert.equal(api.voiceTextFiles([shared, waiting], {}, [{ voiceAssetId: 'unavailable' }]).length, 3)
assert.equal(api.voiceTextFiles([shared, waiting], {}, { unavailable: '保留原文件' }).length, 3)

const githubSource = api.remoteVoiceSource('chihya72', 'gakumas-translation-work', 'main', 'home-voice')
assert.throws(() => api.remoteVoiceSource('chihya72', 'gakumas-translation-work', 'main', '../outside'), /无效/)
const originalFetch = globalThis.fetch
const fetched = []
globalThis.fetch = async (url, options) => {
  fetched.push(new URL(url))
  assert.equal(options.cache, 'no-store')
  return { ok: true, json: async () => url.includes('voices.json') ? [row] : ui, arrayBuffer: async () => new ArrayBuffer(8) }
}
try {
  assert.deepEqual(await githubSource.load(), [row])
  assert.deepEqual(await githubSource.ui(), ui)
  assert.equal((await githubSource.audio(row)).byteLength, 8)
  assert.deepEqual(fetched.map((url) => url.pathname), [
    '/chihya72/gakumas-translation-work/main/home-voice/data/voices.json',
    '/chihya72/gakumas-translation-work/main/home-voice/data/subtitle_ui.json',
    `/chihya72/gakumas-translation-work/main/home-voice/audio/acb/${id}.acb`,
  ])
} finally { globalThis.fetch = originalFetch }

const previousSourceKey = 'github:chihya72/Gakumas-Home-Voice-Translate/main'
const oldDraftKey = `home-voice-drafts:${previousSourceKey}`
const newDraftKey = `home-voice-drafts:${githubSource.key}`
const cachedDrafts = new Map([[oldDraftKey, JSON.stringify({ [id]: edit })]])
const storage = { getItem: (key) => cachedDrafts.get(key) ?? null, setItem: (key, value) => cachedDrafts.set(key, value) }
assert.deepEqual(api.restoreVoiceDrafts(githubSource, storage, previousSourceKey), { [id]: edit })
assert.equal(cachedDrafts.get(newDraftKey), cachedDrafts.get(oldDraftKey))
cachedDrafts.set(newDraftKey, '{}')
assert.deepEqual(api.restoreVoiceDrafts(githubSource, storage, previousSourceKey), {})
cachedDrafts.set(newDraftKey, JSON.stringify({ [id]: correctedReview }))
assert.deepEqual(api.restoreVoiceDrafts(githubSource, storage, previousSourceKey), { [id]: correctedReview })

// Simulate a concurrent edit to another ID: retain it while saving our selected ID.
const other = { ...row, voiceAssetId: 'sud_vo_system_amao_home_cmmn-04', ja: '最新原文', zh: '其他人的译文' }

// The queue spans pages and scenes, while unconfirmed and legacy drafts stay local.
const queued = { ...api.voiceDraft(row, correctedReview), queued: true }
const drafts = { [id]: queued, [other.voiceAssetId]: api.completedVoiceEdit(other), [unresolved.voiceAssetId]: api.voiceDraft(unresolved) }
cachedDrafts.set(newDraftKey, JSON.stringify(drafts))
const restored = api.restoreVoiceDrafts(githubSource, storage, previousSourceKey)
const byId = new Map([shared, other, unresolved].map((item) => [item.voiceAssetId, item]))
assert.deepEqual(api.voiceReviewQueue(byId, restored).map((item) => item.id), [id])
assert.equal(api.nextVoiceToReview([row, waiting, other], id, restored, {}), other)
assert.equal(api.nextVoiceToReview([row, waiting, other], other.voiceAssetId, restored, {}), undefined)
assert.equal(api.nextVoiceToReview([other, row], id, restored, {}), other)
assert.equal(api.nextVoiceToReview([other, row], id, restored, { [other.voiceAssetId]: drafts[other.voiceAssetId] }), undefined)
const remoteChange = { ...row, zh: '协作者的新译文' }
byId.set(id, remoteChange)
const blocked = api.voiceReviewQueue(byId, restored)
assert.equal(blocked.length, 1)
assert.match(blocked[0].conflict, /修改/)
assert.equal(blocked[0].edit.zh, row.zh)
assert.throws(() => api.completedVoiceEdit(remoteChange, queued), /修改/)
const reconciled = api.voiceDraft(remoteChange, queued)
assert.equal(reconciled.baseZh, remoteChange.zh)
assert.equal(reconciled.zh, queued.zh)
assert.deepEqual(api.voiceReviewQueue(byId, { [id]: reconciled }), [])
assert.equal(api.mergeVoiceEdits([remoteChange], { [id]: api.completedVoiceEdit(remoteChange, reconciled) })[0].zh, queued.zh)
byId.delete(id)
assert.match(api.voiceReviewQueue(byId, restored)[0].conflict, /移除/)
assert.throws(() => api.completedVoiceEdit({ ...row, audio_missing: true }), /音源/)

// GitHub writes are one commit based on the read HEAD; no force push or WAV blob.
const b64 = (value) => Buffer.from(JSON.stringify(value)).toString('base64')
function githubMock({
  catalog = [row, other], advanceTo, patchError, failUpload = false,
  legacy = false, previous = { subtitles: [{ voiceAssetId: id }] },
} = {}) {
  let head = 'head'
  let active = 0
  let nextCommit = 0
  const requests = []
  const peak = { reads: 0 }
  async function request(endpoint, args) {
    requests.push({ endpoint, args })
    assert.equal(args.owner, 'chihya72')
    assert.equal(args.repo, 'gakumas-translation-work')
    if (endpoint.includes('/branches/')) {
      assert.equal(args.branch, 'main')
      assert.ok(args._cb)
      const tree = { sha: head === 'head' ? 'base-tree' : 'latest-tree' }
      return { data: { commit: { sha: head, commit: { tree } } } }
    }
    if (endpoint.includes('/contents/')) {
      peak.reads = Math.max(peak.reads, ++active)
      await Promise.resolve()
      active--
      assert.equal(args.ref, head)
      assert.match(args.headers.accept, /raw/)
      if (args.path === 'home-voice/data/voices.json') {
        if (legacy) return { data: { encoding: 'none', sha: 'catalog-' + head } }
        return { data: JSON.stringify(catalog) }
      }
      if (args.path === 'home-voice/exports/home_voice_subtitles.json') {
        if (!previous) throw new Error('subtitle read failed')
        return { data: new TextEncoder().encode(JSON.stringify(previous)).buffer }
      }
      assert.equal(args.path, 'home-voice/data/subtitle_ui.json')
      return { data: legacy ? { encoding: 'base64', content: b64(ui) } : ui }
    }
    if (endpoint.includes('git/blobs/')) {
      assert.equal(args.file_sha, 'catalog-' + head)
      return { data: { content: b64(catalog) } }
    }
    if (endpoint.endsWith('/git/blobs')) {
      if (failUpload) throw new Error('upload failed')
      assert.equal(args.encoding, 'utf-8')
      return { data: { sha: 'catalog-blob' } }
    }
    if (endpoint.endsWith('/git/trees')) {
      for (const file of args.tree) {
        assert.equal(file.mode, '100644')
        assert.equal(file.type, 'blob')
        assert.notEqual('sha' in file, 'content' in file)
      }
      return { data: { sha: 'new-tree' } }
    }
    if (endpoint.endsWith('/git/commits')) {
      assert.deepEqual(args.parents, [head])
      assert.equal(args.tree, 'new-tree')
      return { data: { sha: 'new-' + ++nextCommit } }
    }
    assert.ok(endpoint.startsWith('PATCH'))
    assert.equal(args.ref, 'heads/main')
    assert.equal(args.force, false)
    if (advanceTo && head === 'head') {
      head = 'latest'
      catalog = advanceTo
      throw Object.assign(new Error('branch advanced'), { response: { status: 422 } })
    }
    if (patchError) throw patchError
    head = args.sha
    return { data: {} }
  }
  return { userMeta: { username: 'tester' }, headers: {}, request, requests, peak }
}
const posted = (mock, path) => mock.requests.filter((r) => r.endpoint.startsWith('POST') && r.endpoint.endsWith('/git/' + path))
const patches = (mock) => mock.requests.filter((r) => r.endpoint.startsWith('PATCH'))
const lastTree = (mock) => posted(mock, 'trees').at(-1).args.tree
const wrapper = githubMock()
const { requests } = wrapper
const result = await api.saveGithubVoices(githubSource, { [id]: correctedReview }, wrapper)
assert.equal(result.rows[0].ja, edit.ja)
assert.equal(result.rows[0].zh, row.zh)
assert.equal(result.rows[0].reviewed, true)
assert.ok(result.rows[0].reviewed_at)
assert.equal(result.rows[1].zh, other.zh)
assert.equal(result.rows[1].reviewed, undefined)
assert.equal(row.reviewed, undefined)
assert.equal(posted(wrapper, 'blobs').length, 1)
const tree = lastTree(wrapper)
assert.deepEqual(tree.map((file) => file.path), [
  'home-voice/data/voices.json',
  'home-voice/exports/home_voice_bilingual.json',
  'home-voice/exports/home_voice_bilingual.csv',
  'home-voice/exports/home_voice_subtitles.json',
])
assert.equal(tree[0].sha, 'catalog-blob')
assert.equal(posted(wrapper, 'trees')[0].args.base_tree, 'base-tree')
assert.equal(posted(wrapper, 'commits').length, 1)
assert.equal(patches(wrapper).length, 1)
assert.equal(result.url, 'https://github.com/chihya72/gakumas-translation-work/commit/new-1')
assert.deepEqual(JSON.parse(posted(wrapper, 'blobs')[0].args.content), result.rows)
assert.deepEqual(JSON.parse(tree[3].content), {
  ...subtitleUi, subtitles: result.rows.map(({ voiceAssetId, zh }) => ({ voiceAssetId, text: zh })),
})
assert.equal(tree[2].content, api.bilingualCsv(result.rows))

// Reuse only confirmed files at exactly this head. UI mutations must not enter a subsequent review.
requests.length = 0
result.rows[0].zh = '编辑框里的未确认内容'
const reviewedWithoutChanges = await api.saveGithubVoices(githubSource, { [other.voiceAssetId]: api.completedVoiceEdit(other) }, wrapper)
assert.equal(reviewedWithoutChanges.rows[0].zh, row.zh)
assert.equal(reviewedWithoutChanges.rows[1].reviewed, true)
assert.equal(reviewedWithoutChanges.rows[1].ja, other.ja)
assert.equal(reviewedWithoutChanges.rows[1].zh, other.zh)
assert.equal(reviewedWithoutChanges.rows[1].ja_origin, undefined)
assert.equal(requests.length, 5)
assert.equal(lastTree(wrapper).length, 1)
assert.equal(posted(wrapper, 'commits').length, 1)
await assert.rejects(() => api.saveGithubVoices(githubSource, { [id]: unchangedReview }, {}), /登录 GitHub/)
requests.length = 0
await assert.rejects(() => api.saveGithubVoices(githubSource, {}, wrapper), /没有待提交/)
assert.equal(requests.length, 0)

const legacy = githubMock({ legacy: true })
const oldProxy = await api.saveGithubVoices(githubSource, { [id]: unchangedReview }, legacy)
assert.equal(oldProxy.rows[0].ja, row.ja)
assert.equal(legacy.requests.length, 9)
assert.equal(JSON.parse(lastTree(legacy)[3].content).fontSize, ui.fontSize)

// Both reviews share one tree, one commit and one ref update, including when a third row is untranslated.
const pair = { [id]: correctedReview, [other.voiceAssetId]: { ...api.completedVoiceEdit(other), zh: '批量校对的译文' } }
const mixed = githubMock({ catalog: [row, other, waiting] })
const savedPair = await api.saveGithubVoices(githubSource, pair, mixed)
assert.deepEqual(savedPair.rows.map((item) => item.reviewed), [true, true, undefined])
assert.equal(savedPair.rows[0].ja, edit.ja)
assert.equal(savedPair.rows[1].zh, pair[other.voiceAssetId].zh)
assert.equal(mixed.peak.reads, 3)
assert.equal(mixed.requests.length, 8)
assert.equal(posted(mixed, 'trees').length, 1)
assert.deepEqual(posted(mixed, 'commits').map((r) => r.args.message), ['校对气泡语音 2 条'])
assert.equal(patches(mixed).length, 1)
assert.deepEqual(JSON.parse(posted(mixed, 'blobs')[0].args.content), savedPair.rows)
assert.equal(JSON.parse(lastTree(mixed)[1].content)[0].ja, edit.ja)
assert.ok(lastTree(mixed)[2].content.includes(pair[other.voiceAssetId].zh))
assert.deepEqual(JSON.parse(lastTree(mixed)[3].content).subtitles, savedPair.rows.slice(0, 2).map(({ voiceAssetId, zh }) => ({ voiceAssetId, text: zh })))
mixed.requests.length = 0
const changedJa = { ...api.completedVoiceEdit(savedPair.rows[0]), ja: '修正済み' }
await api.saveGithubVoices(githubSource, { [id]: changedJa }, mixed)
assert.deepEqual(lastTree(mixed).map((file) => file.path), tree.slice(0, 3).map((file) => file.path))

// An incomplete catalog cannot replace an unreadable subtitle file or remove existing IDs.
const unreadable = githubMock({ catalog: [row, waiting], previous: null })
await assert.rejects(() => api.saveGithubVoices(githubSource, { [id]: unchangedReview }, unreadable), /subtitle read failed/)
assert.equal(posted(unreadable, 'blobs').length, 0)
const protectedFile = githubMock({ catalog: [row, waiting], previous: { subtitles: [{ voiceAssetId: waiting.voiceAssetId }] } })
await api.saveGithubVoices(githubSource, { [id]: unchangedReview }, protectedFile)
assert.equal(lastTree(protectedFile).length, 3)
const complete = githubMock({ previous: null })
await api.saveGithubVoices(githubSource, pair, complete)
assert.equal(lastTree(complete).length, 4)

const concurrent = { ...row, voiceAssetId: 'added', zh: '协作者刚提交的其他译文' }
const moved = githubMock({ advanceTo: [row, other, concurrent] })
const merged = await api.saveGithubVoices(githubSource, pair, moved)
assert.deepEqual(merged.rows[2], concurrent)
assert.deepEqual(posted(moved, 'trees').map((r) => r.args.base_tree), ['base-tree', 'latest-tree'])
assert.deepEqual(posted(moved, 'commits').map((r) => r.args.parents), [['head'], ['latest']])
assert.equal(patches(moved).length, 2)
assert.equal(JSON.parse(lastTree(moved)[3].content).subtitles[2].text, concurrent.zh)

// A changed target at the new head must abort the entire retry before it uploads anything.
const clash = githubMock({ advanceTo: [row, { ...other, zh: '同一条已修改' }] })
await assert.rejects(() => api.saveGithubVoices(githubSource, pair, clash), (error) => {
  assert.ok(error instanceof api.VoiceConflictError)
  assert.equal(error.rows[1].zh, '同一条已修改')
  return true
})
assert.equal(posted(clash, 'blobs').length, 1)
assert.equal(patches(clash).length, 1)
const rejected = Object.assign(new Error('rejected'), { status: 409 })
const stationary = githubMock({ patchError: rejected })
await assert.rejects(() => api.saveGithubVoices(githubSource, pair, stationary), rejected)
assert.equal(patches(stationary).length, 1)
const movedAgain = githubMock({ advanceTo: [row, other, concurrent], patchError: rejected })
await assert.rejects(() => api.saveGithubVoices(githubSource, pair, movedAgain), rejected)
assert.equal(patches(movedAgain).length, 2)
const failed = githubMock({ failUpload: true })
await assert.rejects(() => api.saveGithubVoices(githubSource, pair, failed), /upload failed/)
assert.equal(posted(failed, 'trees').length, 0)
assert.equal(patches(failed).length, 0)
console.log('Home voice checks passed: drafts, review states, raw and legacy GitHub reads, single and batch commits, reuse, concurrent edits and failures.')
