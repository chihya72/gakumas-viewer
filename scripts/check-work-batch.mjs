// Run the actual batch and Git code with local stand-ins for network requests.
import assert from 'node:assert/strict'
import { build } from 'esbuild'

const bundle = await build({
  stdin: {
    contents: `export * from './src/helper/work-batch'
      export * from './src/helper/workflow'
      export * from './src/helper/work-git'`,
    resolveDir: process.cwd(),
  },
  bundle: true,
  write: false,
  format: 'cjs',
  platform: 'browser',
  define: {
    'import.meta.env':
      '{"VITE_PRETRANSLATION_DIR":"https://github.com/test/test/blob/main/"}',
  },
  plugins: [
    {
      name: 'offline',
      setup(b) {
        b.onResolve({ filter: /^\.\/path$/ }, () => ({
          path: 'path',
          namespace: 'offline',
        }))
        b.onLoad({ filter: /.*/, namespace: 'offline' }, () => ({
          contents: 'export function parseGithubBlobUrl() {}',
        }))
      },
    },
  ],
})
const mod = { exports: {} }
new Function('module', bundle.outputFiles[0].text)(mod)
const {
  archiveBatch,
  claimBatch,
  replaceProofreadsBatch,
  saveAdminBatch,
  setAssigneeUsers,
  docFromIssue,
  setTrackInBody,
  commitTextFiles,
  workTarget,
  saveSourceTimes,
} = mod.exports
const encode = (text) => Buffer.from(text, 'utf8').toString('base64')
const csv =
  'id,name,text,trans\r\n0001,咲季,あ,啊\r\ninfo,x.txt,,\r\n译者,译者甲,,'
const members = { 译者甲: { github: 'a' }, 校对乙: { github: 'b' } }
setAssigneeUsers(members)
let dictReads = 0
globalThis.fetch = async (url) => {
  if (url.includes('name_dictionary.json')) dictReads++
  return {
    ok: true,
    json: async () => ({}),
    text: async () => '[message text=あ name=咲季]',
  }
}
const blank = { user: '', state: '待认领' }
const tr = { user: 'a', state: '完成' }
const pr = { user: 'b', state: '完成' }
const wait = () => new Promise((resolve) => setTimeout(resolve, 2))

function fixture(count = 7) {
  const issues = Array.from({ length: count }, (_, i) => ({
    number: i + 1,
    title: 'adv_batch_' + i,
    state: 'open',
    body: setTrackInBody(setTrackInBody('', 'tr', tr), 'pr', blank),
    labels: [{ name: '保留' }],
    assignees: [{ login: 'a' }],
  }))
  const docs = issues.map(docFromIssue)
  const edits = docs.map((original) => ({
    original,
    doc: { ...original, pr },
    translatorDisplay: '译者甲',
  }))
  const disk = new Map([['users.json', JSON.stringify(members)]])
  for (const d of docs) {
    disk.set(
      'records/' + d.title + '.json',
      JSON.stringify({
        translation: {
          state: '完成',
          display_id: '译者甲',
          operator_github: 'a',
          revision: 1,
        },
        proofread: { state: '待认领', revision: 0 },
        artifacts: {},
      })
    )
    disk.set(d.translatedPath, csv)
    disk.set(d.proofreadPath, csv)
  }
  const stats = {
    reads: [],
    issueReads: 0,
    active: 0,
    peak: 0,
    writes: [],
    trees: [],
    commits: 0,
    pushes: 0,
    failed: new Set(),
    list: 0,
    rejectCommit: false,
  }
  let tree = 'root'
  const wrapper = {
    async getContent(_o, _r, sha, path) {
      assert.ok(sha === 'head' || path === 'source_times.json')
      stats.reads.push(path)
      await wait()
      if (!disk.has(path)) throw { status: 404 }
      return { content: encode(disk.get(path)), sha: 'blob-' + path }
    },
    async listIssues() {
      stats.list++
      return structuredClone(issues)
    },
    async getIssue(_o, _r, number) {
      stats.issueReads++
      await wait()
      return structuredClone(issues[number - 1])
    },
    async updateIssue(_o, _r, number, next) {
      stats.writes.push({ number, pushes: stats.pushes })
      stats.peak = Math.max(stats.peak, ++stats.active)
      await wait()
      stats.active--
      if (stats.failed.has(number)) throw new Error('模拟工单更新失败')
      return Object.assign(issues[number - 1], next)
    },
    async request(endpoint, args) {
      if (endpoint.includes('/branches/'))
        return {
          data: { commit: { sha: 'head', commit: { tree: { sha: tree } } } },
        }
      if (endpoint.includes('trees/{tree_sha}')) {
        const root = [{ path: 'proofread_csv', sha: 'subdir' }]
        const entries = docs
          .filter((d) => disk.has(d.proofreadPath))
          .map((d) => ({
            path: d.proofreadPath.slice('proofread_csv/'.length),
          }))
        return { data: { tree: args.recursive ? entries : root } }
      }
      if (endpoint.endsWith('/trees')) {
        assert.equal(args.base_tree, tree)
        stats.trees.push(args.tree)
        tree = 'tree-' + stats.trees.length
        return { data: { sha: tree } }
      }
      if (endpoint.endsWith('/commits')) {
        assert.equal(args.tree, tree)
        assert.deepEqual(args.parents, ['head'])
        stats.commits++
        return { data: { sha: 'new' } }
      }
      if (endpoint.startsWith('PATCH')) {
        if (stats.rejectCommit) throw new Error('模拟分支更新失败')
        assert.equal(args.force, false)
        stats.pushes++
        for (const file of stats.trees.flat()) {
          if (file.content != null) disk.set(file.path, file.content)
          if (file.sha === null) disk.delete(file.path)
        }
        return { data: {} }
      }
      throw new Error(endpoint)
    },
    commitFiles(_o, _r, _b, message, files, retries, head) {
      return commitTextFiles(this, workTarget, message, files, head, retries)
    },
  }
  return { wrapper, stats, docs, issues, edits, disk }
}

{
  const { wrapper, edits, stats } = fixture()
  const saved = await saveAdminBatch(wrapper, edits)
  assert.deepEqual(saved.failed, [])
  assert.equal(saved.done.length, 7)
  assert.equal(stats.commits, 1)
  assert.equal(stats.pushes, 1)
  assert.equal(stats.writes.length, 7)
  assert.ok(stats.writes.every((w) => w.pushes === 1))
  assert.equal(stats.peak, 4)
  assert.equal(stats.trees[0].length, 7)
  const again = await saveAdminBatch(wrapper, edits)
  assert.equal(again.skipped.length, 7)
  assert.equal(stats.commits, 1)
  assert.equal(stats.writes.length, 7)
  console.log(
    'Admin save: 7 records, 1 commit, 7 issue updates, peak',
    stats.peak,
    'workers. Repeat: 0 writes.'
  )
}
{
  const { wrapper, edits, stats, disk, docs, issues } = fixture(4)
  disk.delete(docs[0].proofreadPath)
  disk.delete(docs[1].proofreadPath)
  disk.delete(docs[1].translatedPath)
  issues[2].body = setTrackInBody(issues[2].body, 'pr', {
    user: 'other',
    state: '进行中',
  })
  edits[3].doc.tr = pr
  edits[3].translatorDisplay = '校对乙'
  const saved = await saveAdminBatch(wrapper, edits)
  assert.deepEqual(saved.done.sort(), [1, 4])
  assert.deepEqual(saved.failed.map((f) => f.number).sort(), [2, 3])
  assert.equal(stats.pushes, 1)
  assert.equal(issues[1].state, 'open')
  assert.equal(disk.get(docs[0].proofreadPath), csv)
  assert.match(disk.get(docs[3].translatedPath), /校对乙/)
  assert.match(disk.get(docs[3].proofreadPath), /校对乙/)
  assert.equal(
    JSON.parse(disk.get('records/adv_batch_0.json')).proofread.revision,
    1
  )
  assert.ok(disk.has('proofread_txt/adv_batch_0.txt'))
}
{
  const { wrapper, edits, stats } = fixture()
  stats.rejectCommit = true
  await assert.rejects(saveAdminBatch(wrapper, edits), /模拟分支更新失败/)
  assert.equal(stats.writes.length, 0)
  let active = true
  await assert.rejects(
    saveAdminBatch(
      wrapper,
      edits,
      () => {
        active = false
      },
      () => active
    ),
    /账号/
  )
  assert.equal(stats.writes.length, 0)
}
{
  const { wrapper, edits, stats, disk, issues } = fixture(3)
  // The claim is committed but its Issue update is still pending.
  const record = JSON.parse(disk.get('records/adv_batch_0.json'))
  record.proofread = { state: '进行中', operator_github: 'other' }
  disk.set('records/adv_batch_0.json', JSON.stringify(record))
  const saved = await saveAdminBatch(wrapper, edits.slice(0, 1))
  assert.match(saved.failed[0].reason, /记录与工单不一致/)
  issues[1].body = setTrackInBody(issues[1].body, 'pr', pr)
  issues[2].title = 'new-title'
  const replaced = await replaceProofreadsBatch(
    wrapper,
    edits.map(({ original: doc }) => ({
      doc,
      file: { text: async () => csv },
      operatorGithub: 'b',
      translatorDisplay: '译者甲',
    }))
  )
  assert.equal(replaced.failed.length, 3)
  assert.equal(stats.commits, 0)
  assert.equal(stats.writes.length, 0)
}
{
  const { wrapper, edits, stats, disk, docs } = fixture(1)
  const record = JSON.parse(disk.get('records/adv_batch_0.json'))
  record.direct_machine_proofread = true
  disk.set('records/adv_batch_0.json', JSON.stringify(record))
  disk.delete(docs[0].proofreadPath)
  edits[0].doc.tr = { ...tr, user: 'new' }
  edits[0].translatorDisplay = '新译者'
  const saved = await saveAdminBatch(wrapper, edits)
  assert.deepEqual(saved.failed, [])
  assert.equal(stats.commits, 1)
  assert.match(disk.get(docs[0].translatedPath), /新译者/)
  assert.match(disk.get(docs[0].proofreadPath), /新译者/)
}
{
  const { wrapper, docs, stats, issues } = fixture()
  stats.failed.add(4)
  const saved = await archiveBatch(wrapper, docs)
  assert.equal(saved.done.length, 6)
  assert.equal(saved.failed[0].number, 4)
  assert.equal(stats.peak, 4)
  assert.equal(stats.commits, 0)
  assert.deepEqual(issues[0].labels, ['保留', '已存档'])
  console.log('Archive: 4 concurrent updates, 1 failure, 6 successful.')
}
for (const role of ['pr', 'tr']) {
  const { wrapper, docs, stats, issues, disk } = fixture()
  if (role === 'tr') {
    for (const issue of issues) {
      issue.body = setTrackInBody(issue.body, role, blank)
      disk.delete('records/' + issue.title + '.json')
    }
  }
  issues[1].body = setTrackInBody(issues[1].body, role, {
    user: 'other',
    state: '进行中',
  })
  stats.failed.add(5)
  const result = await claimBatch(wrapper, docs, role, 'b')
  assert.deepEqual(result.skipped, [2])
  assert.equal(result.done.length, 5)
  assert.equal(result.latest.length, 5)
  assert.equal(result.failed[0].number, 5)
  assert.equal(stats.peak, 4)
  assert.equal(stats.commits, 1)
  assert.equal(stats.trees[0].length, 6)
  stats.failed.clear()
  const retried = await claimBatch(wrapper, [docs[4]], role, 'b')
  assert.deepEqual(retried.done, [5])
  assert.equal(stats.commits, 1)
  console.log(
    'Claim',
    role,
    '1 commit, concurrent issue sync, skip taken, retry only failure.'
  )
}
{
  const { wrapper, docs, stats, disk } = fixture()
  const items = docs.map((doc) => ({
    doc,
    file: { text: async () => csv.replace('啊', '呀') },
    operatorGithub: 'b',
    translatorDisplay: '译者甲',
  }))
  disk.set(
    'records/adv_batch_0.json',
    JSON.stringify({
      proofread: { revision: 5 },
      artifacts: { proofread_draft: { path: 'draft.csv' } },
    })
  )
  dictReads = 0
  const result = await replaceProofreadsBatch(wrapper, items)
  assert.deepEqual(result.failed, [])
  assert.equal(stats.commits, 1)
  assert.equal(stats.writes.length, 0)
  assert.equal(stats.reads.filter((p) => p === 'users.json').length, 1)
  assert.equal(dictReads, 1)
  assert.equal(
    stats.trees[0].filter((f) => f.path.startsWith('proofread_backup/')).length,
    7
  )
  assert.equal(stats.trees[0].filter((f) => f.path.endsWith('.txt')).length, 7)
  assert.ok(
    stats.trees[0].some((f) => f.path === 'draft.csv' && f.sha === null)
  )
  assert.equal(
    JSON.parse(disk.get('records/adv_batch_0.json')).proofread.revision,
    6
  )
  assert.match(disk.get(docs[0].proofreadPath), /呀/)
  console.log(
    'Replace: 7 documents, 1 commit including backups, records, TXT, draft deletion.'
  )
}
{
  const { wrapper, edits, stats } = fixture(30)
  const result = await saveAdminBatch(wrapper, edits)
  assert.equal(result.done.length, 30)
  assert.equal(stats.list, 1)
  assert.equal(stats.reads.length, 30)
  assert.equal(stats.pushes, 1)
}
{
  const { wrapper, stats } = fixture()
  const content = encode('大'.repeat(800000))
  await commitTextFiles(wrapper, workTarget, 'large', [
    { path: 'a', content },
    { path: 'b', content },
  ])
  assert.equal(stats.trees.length, 2)
  assert.equal(stats.commits, 1)
  assert.equal(stats.pushes, 1)
}
{
  const { wrapper, disk, docs } = fixture(1)
  disk.set('source_times.json', 'broken')
  docs[0].sourceCommitTime = '2020-01-01'
  await assert.rejects(saveSourceTimes(wrapper, docs), SyntaxError)
}
{
  const { readNames, saveName, nameValue } = mod.exports
  let file
  let writes = 0
  const wrapper = {
    async getContent(owner, repo, branch, path, fresh) {
      assert.deepEqual({ owner, repo, branch }, workTarget)
      assert.equal(path, 'name_dictionary.json')
      assert.equal(fresh, true)
      if (!file) throw { status: 404 }
      return file
    },
    async request(method, params) {
      assert.match(method, /^PUT /)
      assert.equal(params.path, 'name_dictionary.json')
      assert.equal(params.sha, file?.sha)
      file = { sha: String(++writes), content: params.content }
    },
  }
  await assert.rejects(readNames(wrapper, false), { status: 404 })
  const seed = (await readNames(wrapper)).names
  assert.equal(seed['ことね'], '琴音')
  assert.equal(nameValue(seed, 'constructor'), undefined)
  await saveName(wrapper, '新しい人', undefined, ' 新人物 ')
  const updated = await saveName(wrapper, 'ことね', '琴音', '琴音酱')
  assert.deepEqual(updated, { ...seed, 新しい人: '新人物', ことね: '琴音酱' })
  assert.deepEqual((await readNames(wrapper)).names, updated)
  const raw = '[message text=はい name=ことね]\n[message text=はい name=新しい人]'
  const proof = 'id,name,text,trans\n0000000000000,ことね,はい,好的\n0000000000000,新しい人,はい,是\ninfo,x.txt,,'
  const { buildCompletedTxt } = mod.exports
  assert.equal(
    buildCompletedTxt(raw, proof, (await readNames(wrapper, false)).names),
    '[message text=好的 name=琴音酱]\n[message text=是 name=新人物]'
  )
  assert.throws(() => buildCompletedTxt(raw, proof.replace('好的', ''), updated), /缺少校对译文/)
  await assert.rejects(saveName(wrapper, 'ことね', '琴音', '别名'), /已变更/)
  await assert.rejects(saveName(wrapper, '新しい人', undefined, '别名'), /已变更/)
  await assert.rejects(saveName(wrapper, '人', undefined, '  '), /不能为空/)
  file.content = encode('{"name":42}')
  await assert.rejects(saveName(wrapper, '人', undefined, '人'), /格式错误/)
  assert.equal(writes, 2)
}
console.log('Batch checks passed.')
