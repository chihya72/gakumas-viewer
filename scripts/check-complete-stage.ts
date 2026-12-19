// completeStage 实跑检查：假 wrapper 记录提交了哪些文件，不碰网络。
// 跑法：npm run check:stage
import {
  aiCompleteTranslation,
  buildChineseTxt,
  canonicalOperator,
  claimWorkTrack,
  completeStage,
  draftInfoOf,
  myStatusOf,
  sameWorkUser,
  loadSourceTimes,
  parseTrack,
  saveDraft,
  setAssigneeUsers,
  syncRecordTracks,
  StaleRevisionError,
} from '../src/helper/workflow'
import { commitTextFiles } from '../src/helper/work-git'

const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
const un = (s) => Buffer.from(s, 'base64').toString('utf8')

const CSV = 'id,name,text,trans\r\n0001,咲季,あ,啊\r\ninfo,x.txt,,\r\n译者,,,'

function makeWrapper({ record, existingOutput }) {
  const commits = []
  const reads = []
  return {
    commits,
    reads,
    headers: {},
    async request(endpoint, args) {
      if (!endpoint.endsWith('branches/{branch}') || !args._cb)
        throw new Error('意外请求 ' + endpoint)
      return { data: { commit: { sha: 'head', commit: { tree: { sha: 'tree' } } } } }
    },
    async getContent(owner, repo, branch, path) {
      reads.push({ branch, path })
      if (path.startsWith('records/')) {
        if (!record) throw { response: { status: 404 } }
        return { content: b64(JSON.stringify(record)), sha: 'old-record' }
      }
      if (path === 'users.json')
        return {
          content: b64(JSON.stringify({ 悸动: { github: 'kkdou3', qq: '' } })),
        }
      if (existingOutput && path === existingOutput.path)
        return { content: b64(existingOutput.text), sha: 'old-output' }
      throw { response: { status: 404 } }
    },
    async commitFiles(owner, repo, branch, message, files, retries, head) {
      commits.push({ message, files, head })
      return 'fakesha'
    },
  }
}

globalThis.fetch = async () => ({ ok: false })
globalThis.localStorage = {
  getItem: () => null,
  setItem: () => undefined,
}

const base = {
  fileId: 'adv_dear_hume_099',
  sourcePath: 'translated_csv/adv/dear/hume/099.csv',
  contentB64: b64(CSV),
  operatorGithub: 'kkdou3',
  translatorDisplay: '悸动',
}

let fail = 0
const check = (name, cond, extra = '') => {
  if (!cond) fail++
  console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${extra ? '  ' + extra : ''}`)
}

// 1) 版本一致 → 正常提交
{
  const w = makeWrapper({
    record: { translation: { revision: 3 }, proofread: {} },
  })
  const r = await completeStage(w, { ...base, role: 'tr', baseRevision: 3 })
  const files = w.commits[0].files.map((f) => f.path)
  check('版本一致可提交', w.commits.length === 1)
  check('正式稿及操作者读取与提交使用同一版本',
    w.commits[0].head.sha === 'head' && w.reads.length === 3 &&
      w.reads.every((r) => r.branch === w.commits[0].head.sha))
  check(
    '一次提交包含正式稿与记录',
    files.includes(base.sourcePath) &&
      files.includes('records/adv_dear_hume_099.json'),
    JSON.stringify(files)
  )
  const rec = JSON.parse(
    un(w.commits[0].files.find((f) => f.path.endsWith('.json')).content)
  )
  check(
    'revision 递增 3→4',
    rec.translation.revision === 4,
    String(rec.translation.revision)
  )
  check('记录写入操作者', rec.translation.display_id === '悸动')
  check(
    '时间戳为秒级 Z',
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(rec.translation.timestamp),
    rec.translation.timestamp
  )
  const out = un(
    w.commits[0].files.find((f) => f.path === base.sourcePath).content
  )
  check(
    '署名行已写入',
    out.trim().endsWith('译者,悸动,,'),
    JSON.stringify(out.slice(-14))
  )
}

// 2) 版本落后 → 拒绝，且不提交任何内容
{
  const w = makeWrapper({
    record: { translation: { revision: 5 }, proofread: {} },
  })
  let err = null
  try {
    await completeStage(w, { ...base, role: 'tr', baseRevision: 3 })
  } catch (e) {
    err = e
  }
  check('旧稿被拒绝', err instanceof StaleRevisionError)
  check('拒绝时未产生提交', w.commits.length === 0)
  check(
    '提示含两个版本号',
    /第 3 版/.test(err?.message || '') && /第 5 版/.test(err?.message || '')
  )
}

// 3) baseRevision = -1 → 跳过校验
{
  const w = makeWrapper({
    record: { translation: { revision: 9 }, proofread: {} },
  })
  await completeStage(w, { ...base, role: 'tr', baseRevision: -1 })
  check('-1 跳过 CAS', w.commits.length === 1)
}

// 4) 已有正式稿且内容不同 → 轮换出备份
{
  const w = makeWrapper({
    record: { translation: { revision: 1 }, proofread: {} },
    existingOutput: { path: base.sourcePath, text: '旧的正式稿内容' },
  })
  await completeStage(w, { ...base, role: 'tr', baseRevision: 1 })
  const files = w.commits[0].files.map((f) => f.path)
  check(
    '旧稿轮换为备份',
    files.includes('translated_backup/adv/dear/hume/099.csv'),
    JSON.stringify(files)
  )
  const backup = w.commits[0].files.find((f) => f.path.includes('_backup'))
  check('备份内容是旧稿', un(backup.content) === '旧的正式稿内容')
  check('备份复用旧稿 blob', backup.sha === 'old-output')
}

// 5) 内容与现有正式稿完全相同 → 不产生备份
{
  const stampedSame = CSV.replace('译者,,,', '译者,悸动,,')
  const w = makeWrapper({
    record: { translation: { revision: 1 }, proofread: {} },
    existingOutput: { path: base.sourcePath, text: stampedSame },
  })
  await completeStage(w, { ...base, role: 'tr', baseRevision: 1 })
  const files = w.commits[0].files.map((f) => f.path)
  check(
    '内容未变不留备份',
    !files.some((p) => p.includes('_backup')),
    JSON.stringify(files)
  )
}

// 6) 直接校对 → 翻译轨同步一份
{
  const w = makeWrapper({
    record: {
      translation: { revision: 0 },
      proofread: { revision: 0 },
      direct_machine_proofread: true,
    },
  })
  const r = await completeStage(w, {
    ...base,
    role: 'pr',
    sourcePath: 'proofread_csv/adv/dear/hume/099.csv',
    baseRevision: 0,
  })
  const files = w.commits[0].files.map((f) => f.path)
  check('直接校对返回 true', r.directProofread === true)
  check(
    '同步写入翻译稿',
    files.includes('translated_csv/adv/dear/hume/099.csv'),
    JSON.stringify(files)
  )
}

// 7) 记录不存在 → 用空骨架，不炸
{
  const w = makeWrapper({ record: null })
  await completeStage(w, { ...base, role: 'tr', baseRevision: 0 })
  const rec = JSON.parse(
    un(w.commits[0].files.find((f) => f.path.endsWith('.json')).content)
  )
  check(
    '缺记录时新建骨架',
    rec.file_id === 'adv_dear_hume_099' && rec.category === 'dear',
    rec.category
  )
}

// 8) 中途保存：只写草稿和记录，不碰正式稿与状态
{
  const w = makeWrapper({
    record: { translation: { revision: 2, state: '进行中' }, proofread: {} },
  })
  const r = await saveDraft(w, {
    fileId: base.fileId,
    role: 'tr',
    sourcePath: base.sourcePath,
    contentB64: base.contentB64,
    operatorGithub: 'kkdou3',
  })
  const files = w.commits[0].files.map((f) => f.path)
  check(
    '草稿写入 translated_draft',
    files.includes('translated_draft/adv/dear/hume/099.csv'),
    JSON.stringify(files)
  )
  check('不触碰正式稿', !files.includes(base.sourcePath))
  const rec = JSON.parse(
    un(w.commits[0].files.find((f) => f.path.endsWith('.json')).content)
  )
  check(
    '正式 revision 不变',
    rec.translation.revision === 2,
    String(rec.translation.revision)
  )
  check(
    '完成状态不变',
    rec.translation.state === '进行中',
    rec.translation.state
  )
  check('draft_revision 递增', rec.translation.draft_revision === 1)
  check('记下基准版本', rec.artifacts.translation_draft.based_on_revision === 2)
  check('返回值一致', r.draftRevision === 1 && r.baseRevision === 2)
}

// 9) 草稿新鲜度与归属判定
{
  const mk = (basedOn: number, revision: number, who: string) => ({
    translation: { revision },
    artifacts: {
      translation_draft: {
        path: 'p.csv',
        based_on_revision: basedOn,
        operator_github: who,
        display_id: who,
      },
    },
  })
  check(
    '同版本且本人 → 可恢复',
    (() => {
      const i = draftInfoOf(mk(2, 2, 'kkdou3'), 'tr', 'kkdou3')!
      return !i.stale && i.mine
    })()
  )
  check(
    '正式稿已推进 → 过期',
    draftInfoOf(mk(2, 3, 'kkdou3'), 'tr', 'kkdou3')!.stale
  )
  check(
    '他人草稿 → 非本人',
    !draftInfoOf(mk(2, 2, 'other'), 'tr', 'kkdou3')!.mine
  )
  check(
    '大小写不同的同一人',
    draftInfoOf(mk(2, 2, 'KKDou3'), 'tr', 'kkdou3')!.mine
  )
  check(
    '无草稿返回 null',
    draftInfoOf({ translation: { revision: 1 } }, 'tr', 'kkdou3') === null
  )
}

// 10) 完成时删除草稿并清空元信息
{
  const w = makeWrapper({
    record: {
      translation: { revision: 1, draft_revision: 3 },
      proofread: {},
      artifacts: {
        translation_draft: { path: 'translated_draft/adv/dear/hume/099.csv' },
      },
    },
  })
  await completeStage(w, { ...base, role: 'tr', baseRevision: 1 })
  const del = w.commits[0].files.find((f) => f.path.includes('_draft'))
  check('草稿被删除', del?.content === null, JSON.stringify(del))
  const rec = JSON.parse(
    un(
      w.commits[0].files.find((f) => f.path.endsWith('records/')) ??
        w.commits[0].files.find((f) => f.path.endsWith('.json')).content
    )
  )
  check('元信息已清除', rec.artifacts.translation_draft === undefined)
  check(
    'draft_revision 归零',
    rec.translation.draft_revision === 0,
    String(rec.translation.draft_revision)
  )
}

// 11) 幂等：内容与现有正式稿相同且已完成 → 不推进版本（协议第 7 节）
{
  const stampedSame = CSV.replace('译者,,,', '译者,悸动,,')
  const w = makeWrapper({
    record: {
      translation: { revision: 4, state: '完成' },
      proofread: {},
    },
    existingOutput: { path: base.sourcePath, text: stampedSame },
  })
  await completeStage(w, { ...base, role: 'tr', baseRevision: 4 })
  const rec = JSON.parse(
    un(w.commits[0].files.find((f) => f.path.endsWith('.json')).content)
  )
  check(
    '内容相同不涨版本',
    rec.translation.revision === 4,
    String(rec.translation.revision)
  )
  check('仍然刷新操作者', rec.translation.display_id === '悸动')
  check(
    '幂等提交不留备份',
    !w.commits[0].files.some((f) => f.path.includes('_backup'))
  )
}

// 12) 内容变了则照常推进版本，且只保留一份备份
{
  const w = makeWrapper({
    record: { translation: { revision: 4, state: '完成' }, proofread: {} },
    existingOutput: { path: base.sourcePath, text: '上一版内容' },
  })
  await completeStage(w, { ...base, role: 'tr', baseRevision: 4 })
  const rec = JSON.parse(
    un(w.commits[0].files.find((f) => f.path.endsWith('.json')).content)
  )
  check(
    '内容变了版本 +1',
    rec.translation.revision === 5,
    String(rec.translation.revision)
  )
  const backups = w.commits[0].files.filter((f) => f.path.includes('_backup'))
  check('备份只有一份', backups.length === 1, String(backups.length))
  check('备份是上一版', un(backups[0].content) === '上一版内容')
}

// 草稿也要携带打开页面时看到的正式版本，不能误标成基于最新版本。
{
  const w = makeWrapper({ record: { translation: { revision: 3 } } })
  const error = await saveDraft(w, { ...base, role: 'tr', baseRevision: 2 })
    .catch((e) => e)
  check('旧稿中途保存被拒绝', error instanceof StaleRevisionError && !w.commits.length)
}

// 模拟同一个工单先后被两个用户认领，以及记录写成功后重试同步工单。
{
  const doc = { title: base.fileId, number: 1 }
  const issue = { ...doc, state: 'open', body: '<!-- pr:other:进行中 -->' }
  const w = makeWrapper({ record: { translation: { state: '待认领' } } })
  const writes = []
  w.getIssue = async () => issue
  w.updateIssue = async (_o, _r, _n, next) => Object.assign(issue, next)
  w.request = async (endpoint, args) => {
    if (!endpoint.startsWith('PUT')) throw new Error(endpoint)
    writes.push(args)
  }
  const ok = await claimWorkTrack(w, doc, 'tr', 'tester')
  check('按原记录版本写入并同步当前工单', ok && writes[0].sha === 'old-record' &&
    JSON.parse(un(writes[0].content)).translation.operator_github === 'tester' &&
    parseTrack(issue.body, 'tr').user === 'tester' && parseTrack(issue.body, 'pr').user === 'other')
  check('旧列表不能抢走他人已认领工序', !await claimWorkTrack(w, doc, 'tr', 'second') && writes.length === 1)
  issue.body = ''
  issue.state = 'closed'
  check('已关闭工单不可再认领', !await claimWorkTrack(w, doc, 'tr', 'second') && writes.length === 1)
  issue.state = 'open'
  const saved = makeWrapper({ record: JSON.parse(un(writes[0].content)) })
  w.getContent = saved.getContent
  check('记录已被他人认领时不覆盖', !await claimWorkTrack(w, doc, 'tr', 'second'))
  check('本人可单独重试同步工单', await claimWorkTrack(w, doc, 'tr', 'tester') && writes.length === 1)
  const updated = await syncRecordTracks(w, doc.title, { user: '', state: '待认领' }, { user: '', state: '待认领' })
  check('管理页同步工序沿用读取的记录版本', updated && writes.length === 2 && writes[1].sha === 'old-record')
}

{
  const doc = {
    number: 5, aiPath: 'ai_csv/adv/dear/hume/099.csv', translatedPath: base.sourcePath,
  }
  const issue = { title: base.fileId, number: 5, state: 'open', body: '<!-- pr:kkdou3:进行中 -->' }
  const w = makeWrapper({
    record: { translation: { state: '待认领' } },
    existingOutput: { path: doc.aiPath, text: CSV },
  })
  w.getIssue = async () => issue
  w.updateIssue = async (_o, _r, _n, next) => Object.assign(issue, next)
  await aiCompleteTranslation(w, doc, 'kkdou3', '悸动')
  const record = JSON.parse(un(w.commits[0].files[1].content))
  check('直接采用机翻时成品和记录只写一次提交',
    w.commits.length === 1 && w.commits[0].files[0].path === base.sourcePath &&
    w.commits[0].files[1].path === 'records/' + base.fileId + '.json' &&
    record.direct_machine_proofread === true && record.translation.state === '完成' &&
    parseTrack(issue.body, 'tr').state === '完成' && parseTrack(issue.body, 'pr').state === '进行中')
}

// Git Data 请求使用真实组包逻辑，HTTP 层用内存对象代替。
{
  const target = { owner: 'dummy', repo: 'demo', branch: 'main' }
  const original = { sha: 'head', tree: 'tree' }
  const files = [
    { path: 'draft.csv', content: null },
    { path: 'previous.csv', sha: 'previous', content: b64('旧稿') },
    { path: 'current.csv', content: b64('旧') },
    { path: 'current.csv', content: b64('\uFEFF语音🌸\r\n,') },
  ]
  const requests = []
  let diff = [{ filename: 'other.csv' }]
  const w = {
    async request(endpoint, args) {
      requests.push({ endpoint, args })
      if (endpoint.includes('branches/')) return {
        data: { commit: { sha: 'next', commit: { tree: { sha: 'next-tree' } } } },
      }
      if (endpoint.includes('compare/')) return { data: { files: diff } }
      if (endpoint.startsWith('PATCH') && requests.length === 3)
        throw { status: 422 }
      return { data: { sha: 'result' } }
    },
  }
  await commitTextFiles(w, target, '翻译完成', files, original)
  const tree = requests[0].args.tree
  check('一次建树内联文本，保留 BOM、换行，复用备份并删除草稿',
    tree.length === 3 && tree[0].sha === null && tree[1].sha === 'previous' &&
    tree[2].content === '\uFEFF语音🌸\r\n,' && !requests.some(r => r.endpoint.includes('blobs')))
  check('无关路径变更仅在已比较的版本重试', requests.length === 8 &&
    requests[3].args._cb && requests[4].args.basehead === 'head...next' &&
    requests[5].args.base_tree === 'next-tree' && requests[6].args.parents[0] === 'next' &&
    requests[7].args.force === false)
  for (const conflict of [{ filename: 'current.csv' }, { filename: 'renamed', previous_filename: 'current.csv' }]) {
    requests.length = 0
    diff = [conflict]
    const error = await commitTextFiles(w, target, '校对完成', files, original).catch((e) => e)
    check('同文件修改或改名不覆盖', error.message?.includes('current.csv') && requests.length === 5)
  }
  requests.length = 0
  diff = Array.from({ length: 300 }, (_, i) => ({ filename: 'other-' + i }))
  w.getContent = async (_o, _r, ref, path) => ({ sha: path === 'current.csv' ? ref : 'same' })
  const large = await commitTextFiles(w, target, '校对完成', files, original).catch((e) => e)
  check('大量变更未列出目标文件仍能发现冲突', large.message?.includes('current.csv') && requests.length === 5)
}

{
  let count = 0
  globalThis.fetch = async () => {
    count++
    return { ok: true, json: async () => ({}) }
  }
  const pending = loadSourceTimes()
  check('多个页面并发时共用入库时间清单请求', pending === loadSourceTimes())
  await pending
  check('清单载入完成后不再重复请求', await loadSourceTimes() === undefined && count === 1)
}

// 13) 身份归一：轨道存个人 ID，登录态是 GitHub login
{
  setAssigneeUsers({
    pm: { github: 'chihya72', qq: '1072536235' },
    煉金術式: { github: '', qq: '948279048' },
  })
  check('个人 ID 与 login 视为同一人', sameWorkUser('pm', 'chihya72'))
  check('反向也成立', sameWorkUser('chihya72', 'pm'))
  check('login 大小写不敏感', sameWorkUser('pm', 'CHIHYA72'))
  check('不同人不匹配', !sameWorkUser('pm', 'someone-else'))
  check(
    '空值不匹配任何人',
    !sameWorkUser('', 'chihya72') && !sameWorkUser('pm', '')
  )
  const pr = { user: '', state: '待认领' as const }
  check('QQ-only 成员按个人 ID 匹配', sameWorkUser('煉金術式', '煉金術式'))
  check('空值不会命中 QQ-only 成员', !sameWorkUser('', '煉金術式'))

  // 跨端打通：QQ 认领的可以在网页继续做，反之亦然
  check(
    'QQ 号 ↔ GitHub login 同一人',
    sameWorkUser('qq-1072536235', 'chihya72')
  )
  check('反向也成立', sameWorkUser('chihya72', 'qq-1072536235'))
  check('别人的 QQ 号不匹配', !sameWorkUser('qq-948279048', 'chihya72'))
  // 管理页下拉按规范身份取值，任何形式都要能折算过去
  check('个人 ID → 规范身份', canonicalOperator('pm') === 'chihya72')
  check('qq-号 → 规范身份', canonicalOperator('qq-1072536235') === 'chihya72')
  check('login 保持不变', canonicalOperator('chihya72') === 'chihya72')
  check(
    'QQ-only 成员规范身份是 qq-号',
    canonicalOperator('煉金術式') === 'qq-948279048'
  )
  check('查无此人时原样返回', canonicalOperator('nobody') === 'nobody')
  check('空值仍是空', canonicalOperator('') === '')

  const trFromQq = { user: 'qq-1072536235', state: '进行中' as const }
  check(
    'QQ 认领的工序在网页可编辑',
    myStatusOf(trFromQq, pr, 'chihya72').activeRole === 'tr'
  )

  const tr = { user: 'pm', state: '进行中' as const }
  check(
    '我的进行中轨道可编辑',
    myStatusOf(tr, pr, 'chihya72').activeRole === 'tr'
  )
  check(
    '别人的进行中轨道不可编辑',
    myStatusOf(tr, pr, 'someone-else').activeRole === null
  )
}

// 下载 TXT：短名称不能先改坏长名称，属性只能完整匹配且一次替换。
{
  const rows = [
    {
      id: '0000000000000',
      name: 'ことね',
      text: '長い長い台詞',
      trans: '较长台词',
    },
    {
      id: '0000000000000',
      name: 'ことねの脳内イメージ',
      text: '短い',
      trans: '短句',
    },
  ]
  const raw = [
    '[message text=長い長い台詞 name=ことね]',
    '[message text=短い name=ことねの脳内イメージ]',
    '[message text=短い name=ことねの脳内イメージ]',
    '[message text=<em>ことね</em> name= ことね speaker=x]',
    '[message text=x name=ことね？ rename=ことね]',
    '[message text=x name={user}]',
    '[message text=x name=constructor]',
    '[message text=x name=A.+]',
    '[message text=x name=琴音]',
  ].join('\r\n')
  const dict = {
    ことね: '琴音',
    ことねの脳内イメージ: '琴音的脑补',
    琴音: '另一名字',
    'A.+': '$1\\名字',
  }
  const expected = [
    '[message text=较长台词 name=琴音]',
    '[message text=短句 name=琴音的脑补]',
    '[message text=短句 name=琴音的脑补]',
    '[message text=<em>ことね</em> name= 琴音 speaker=x]',
    '[message text=x name=ことね？ rename=ことね]',
    '[message text=x name={user}]',
    '[message text=x name=constructor]',
    '[message text=x name=$1\\名字]',
    '[message text=x name=另一名字]',
  ].join('\r\n')
  check(
    'TXT 完整人名一次替换，保留标签、未知名称和属性边界',
    buildChineseTxt(raw, rows, dict) === expected
  )
  check(
    'TXT 人名替换不依赖 CSV 顺序',
    buildChineseTxt(raw, [...rows].reverse(), dict) === expected
  )
  check(
    'TXT 人名替换不依赖译文行是否存在',
    buildChineseTxt(raw, [], dict) ===
      expected.replace('较长台词', '長い長い台詞').replaceAll('短句', '短い')
  )
  check('TXT 空字典保持原文', buildChineseTxt(raw, [], {}) === raw)
}

console.log(fail ? `\n${fail} 个用例失败` : '\n全部通过')
process.exit(fail ? 1 : 0)
