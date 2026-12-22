import { mapConcurrent } from './concurrent'
import { readBranchHead, type BranchHead, type WorkFile } from './work-git'
import {
  TRACK_LABEL,
  WORK_OWNER,
  WORK_REPO,
  workTarget,
  archiveIssue,
  commitWorkFiles,
  completionPath,
  docFromIssue,
  finishClaim,
  issueTrackChanges,
  prepareClaim,
  projectRecordTracks,
  readOptionalFile,
  readRecord,
  recordFile,
  sameWorkUser,
  stagePreparer,
  stampTranslator,
  utf8ToBase64,
  type DocTask,
  type Track,
  type TrackKey,
} from './workflow'

export interface BatchResult {
  done: number[]
  skipped: number[]
  failed: { number: number; reason: string }[]
  commitSha?: string
  latest?: DocTask[]
}

type Progress = (message: string) => void
type IsCurrent = () => boolean
type Check = () => void
type Plan = {
  files: WorkFile[]
  sync?: (check: Check) => Promise<DocTask | void>
}
type Pending = Plan & { number: number }

const READ_WORKERS = 6
const ISSUE_WORKERS = 4

function batchState(isCurrent?: IsCurrent) {
  const result: BatchResult = { done: [], skipped: [], failed: [] }
  let stopped = ''
  function check() {
    if (isCurrent && !isCurrent()) throw new Error('登录账号已变化')
    if (stopped) throw new Error(stopped)
  }
  function fail(number: number, error: any, prefix = '') {
    const status = error?.status ?? error?.response?.status
    if (
      status === 429 ||
      (status === 403 && /rate limit/i.test(error?.message))
    )
      stopped = '请求已限流，请稍后重试'
    result.failed.push({
      number,
      reason: prefix + (error?.message || String(error)),
    })
  }
  return { result, check, fail }
}

// 不同工单的 PATCH 互不依赖。某条失败时保留它的编号，已成功的无需重做。
async function syncIssues(
  pending: Pending[],
  state: ReturnType<typeof batchState>,
  progress?: Progress
) {
  const { result, check, fail } = state
  let finished = 0
  await mapConcurrent(
    pending,
    ISSUE_WORKERS,
    async ({ number, sync, files }) => {
      try {
        check()
        const doc = await sync!(check)
        if (doc) (result.latest ??= []).push(doc)
        result.done.push(number)
      } catch (error) {
        fail(number, error, files.length ? '文件已提交，工单同步失败：' : '')
      } finally {
        progress?.(`同步工单 ${++finished}/${pending.length}`)
      }
    }
  )
}

// 所有读取绑定同一个父版本。只合并准备成功的文件，提交失败时不能提前关单。
async function commitBatch<T extends { doc: DocTask }>(
  wrapper: any,
  items: T[],
  label: string,
  prepare: (head: BranchHead) => (item: T) => Promise<Plan | null>,
  progress?: Progress,
  isCurrent?: IsCurrent
): Promise<BatchResult> {
  const state = batchState(isCurrent)
  const { result, check, fail } = state
  if (!items.length) return result
  check()
  progress?.(`准备${label} 0/${items.length}`)
  const head = await readBranchHead(wrapper, workTarget)
  check()
  const planFor = prepare(head)
  const titles = new Set<string>()
  const duplicates = new Set<string>()
  for (const { doc } of items) {
    if (titles.has(doc.title)) duplicates.add(doc.title)
    titles.add(doc.title)
  }
  let finished = 0
  const plans = await mapConcurrent(items, READ_WORKERS, async (item) => {
    const { number, title } = item.doc
    try {
      check()
      if (duplicates.has(title)) throw new Error(`重复的文件名：${title}`)
      const plan = await planFor(item)
      if (plan && (plan.files.length || plan.sync)) return { ...plan, number }
      result.skipped.push(number)
    } catch (error) {
      fail(number, error)
    } finally {
      progress?.(`准备${label} ${++finished}/${items.length}`)
    }
  })
  check()
  const ready = plans.filter((plan): plan is Pending => !!plan)
  const files = ready.flatMap((plan) => plan.files)
  if (files.length) {
    // 不允许同路径的后一个文件覆盖前一篇的成果。
    const paths = new Set<string>()
    for (const { path } of files) {
      if (paths.has(path))
        throw new Error(`多条操作写入同一路径，本批未提交：${path}`)
      paths.add(path)
    }
    const count = ready.filter((plan) => plan.files.length).length
    progress?.(`正在合并提交 ${count} 篇，${files.length} 个文件`)
    check()
    result.commitSha = await commitWorkFiles(
      wrapper,
      files,
      `${label} ${count} 篇`,
      head
    )
  }
  for (const plan of ready) if (!plan.sync) result.done.push(plan.number)
  await syncIssues(
    ready.filter((plan) => plan.sync),
    state,
    progress
  )
  return result
}

export function claimBatch(
  wrapper: any,
  docs: DocTask[],
  key: TrackKey,
  username: string,
  progress?: Progress,
  isCurrent?: IsCurrent
) {
  return commitBatch(
    wrapper,
    docs.map((doc) => ({ doc })),
    `批量认领${TRACK_LABEL[key]}`,
    (head) =>
      async ({ doc }) => {
        const claim = await prepareClaim(wrapper, doc, key, username, head.sha)
        if (!claim) return null
        return {
          files: claim.needsWrite ? [recordFile(doc.title, claim.record)] : [],
          async sync(check) {
            const updated = await finishClaim(
              wrapper,
              doc,
              key,
              username,
              check
            )
            if (!updated) throw new Error('工单认领状态已变化，请刷新核对')
            return updated
          },
        }
      },
    progress,
    isCurrent
  )
}

export async function archiveBatch(
  wrapper: any,
  docs: DocTask[],
  progress?: Progress,
  isCurrent?: IsCurrent
): Promise<BatchResult> {
  const state = batchState(isCurrent)
  progress?.(`存档工单 0/${docs.length}`)
  const pending = docs.map(({ number, title }) => ({
    number,
    files: [],
    sync: (check: Check) => archiveIssue(wrapper, number, title, check),
  }))
  await syncIssues(pending, state, progress)
  return state.result
}

interface Replacement {
  doc: DocTask
  file: File
  operatorGithub: string
  translatorDisplay: string
}

export function replaceProofreadsBatch(
  wrapper: any,
  items: Replacement[],
  progress?: Progress,
  isCurrent?: IsCurrent
) {
  return commitBatch(
    wrapper,
    items,
    '批量替换校对稿',
    (head) => {
      const prepare = stagePreparer(wrapper, head)
      const issueFor = issueReader(wrapper, items.length)
      return async ({ doc, file, operatorGithub, translatorDisplay }) => {
        const output = completionPath(doc.proofreadPath, doc.title, 'pr')
        const [issue, { record }, old, text] = await Promise.all([
          issueFor(doc.number),
          readRecord(wrapper, doc.title, head.sha),
          readOptionalFile(wrapper, head.sha, output),
          file.text(),
        ])
        verifyIssue(issue, { doc, original: doc, translatorDisplay })
        verifyRecord(record, doc, doc)
        const { files } = await prepare(
          {
            fileId: doc.title,
            role: 'pr',
            sourcePath: doc.proofreadPath,
            contentB64: utf8ToBase64(text),
            operatorGithub,
            translatorDisplay,
            baseRevision: -1,
          },
          { record, old }
        )
        files.push(recordFile(doc.title, record))
        return { files }
      }
    },
    progress,
    isCurrent
  )
}

interface AdminEdit {
  doc: DocTask
  original: DocTask
  translatorDisplay: string
}

function sameTrack(a: Track, b: Track) {
  return (
    a.state === b.state && (a.user === b.user || sameWorkUser(a.user, b.user))
  )
}

// Git 提交与工单更新之间有时间差。保护已写入仓库、尚未反映在工单上的认领或交稿。
// 若记录已经是本次目标，则允许重试剩余的工单同步。
function verifyRecord(record: any, original: DocTask, doc: DocTask) {
  for (const key of ['tr', 'pr'] as const) {
    const saved = record[key === 'tr' ? 'translation' : 'proofread']
    if (!saved?.state) continue
    const user =
      saved.operator_github ||
      (saved.operator_qq ? `qq-${saved.operator_qq}` : saved.display_id)
    const matches = (track: Track) =>
      saved.state === track.state && (!user || sameWorkUser(user, track.user))
    if (!matches(original[key]) && !matches(doc[key]))
      throw new Error(`${TRACK_LABEL[key]}记录与工单不一致，请刷新核对`)
  }
}

// 大批量操作共用一份新取的工单列表。单条写回前仍会复查对应工单。
function issueReader(wrapper: any, count: number) {
  let request: Promise<Map<number, any>> | undefined
  return async (number: number) => {
    if (count > 20 && wrapper.listIssues) {
      request ??= wrapper
        .listIssues(WORK_OWNER, WORK_REPO, { state: 'all' })
        .then((all: any[]) => new Map(all.map((i) => [i.number, i])))
      const current = (await request)?.get(number)
      if (current) return current
    }
    return wrapper.getIssue(WORK_OWNER, WORK_REPO, number)
  }
}

function verifyIssue(issue: any, { doc, original }: AdminEdit) {
  const current = docFromIssue(issue)
  if (
    current.title !== doc.title ||
    current.proofreadPath !== doc.proofreadPath ||
    current.translatedPath !== doc.translatedPath
  )
    throw new Error('工单文件已变更，请刷新核对')
  for (const key of ['tr', 'pr'] as const) {
    if (
      !sameTrack(current[key], original[key]) &&
      !sameTrack(current[key], doc[key])
    )
      throw new Error(`${TRACK_LABEL[key]}工序已被修改，请刷新核对`)
  }
  return issueTrackChanges(issue, doc.tr, doc.pr)
}

// 跨页保存时用一次目录清单判断校对稿是否存在，不必下载每一份 CSV。
// 目录被截断或代理不支持树接口时，回退到读取单个文件。
async function proofreadPaths(wrapper: any, head: BranchHead) {
  async function tree(sha: string, nested: boolean) {
    const { data } = await wrapper.request(
      'GET /repos/{owner}/{repo}/git/trees/{tree_sha}',
      {
        owner: WORK_OWNER,
        repo: WORK_REPO,
        tree_sha: sha,
        ...(nested ? { recursive: '1' } : {}),
        headers: wrapper.headers,
      }
    )
    return data.truncated ? null : data.tree
  }
  try {
    const root = await tree(head.tree, false)
    const dir = root?.find((entry: any) => entry.path === 'proofread_csv')
    if (!dir?.sha) return null
    const files = await tree(dir.sha, true)
    if (!files) return null
    return new Set<string>(
      files.map((file: any) => `proofread_csv/${file.path}`)
    )
  } catch {
    return null
  }
}

export function saveAdminBatch(
  wrapper: any,
  items: AdminEdit[],
  progress?: Progress,
  isCurrent?: IsCurrent
) {
  return commitBatch(
    wrapper,
    items,
    '保存剧情工序',
    (head) => {
      const prepare = stagePreparer(wrapper, head)
      const paths =
        items.filter(
          ({ doc, original }) =>
            doc.pr.state === '完成' && doc.tr.user === original.tr.user
        ).length > READ_WORKERS
          ? proofreadPaths(wrapper, head)
          : null
      const issueFor = issueReader(wrapper, items.length)
      return async (item) => {
        const { doc, translatorDisplay } = item
        const { number, title, tr, pr } = doc
        const read = (path: string) => readOptionalFile(wrapper, head.sha, path)
        const [issue, { record, sha }, known] = await Promise.all([
          issueFor(number),
          readRecord(wrapper, title, head.sha),
          paths,
        ])
        const patch = verifyIssue(issue, item)
        verifyRecord(record, item.original, doc)
        const restamp =
          translatorDisplay && tr.user !== docFromIssue(issue).tr.user
        const exists =
          known && doc.proofreadPath.startsWith('proofread_csv/')
            ? known.has(doc.proofreadPath)
            : undefined
        const needsProof = pr.state === '完成'
        const [proof, translation] = await Promise.all([
          restamp || (needsProof && exists === undefined)
            ? read(doc.proofreadPath)
            : null,
          restamp || (needsProof && exists === false)
            ? read(doc.translatedPath)
            : null,
        ])
        const files: WorkFile[] = []
        const generate = needsProof && !(exists ?? !!proof)
        if (generate) {
          const source =
            translation ||
            (!restamp && exists === undefined
              ? await read(doc.translatedPath)
              : null)
          if (!source) throw new Error('缺少翻译稿，无法生成校对稿')
          const stage = await prepare(
            {
              fileId: title,
              role: 'pr',
              sourcePath: doc.proofreadPath,
              contentB64: source.content,
              operatorGithub: pr.user,
              translatorDisplay,
              baseRevision: -1,
            },
            { record, old: null }
          )
          files.push(...stage.files)
        }
        if (restamp) {
          for (const [path, file] of [
            [doc.translatedPath, translation],
            [doc.proofreadPath, proof],
          ] as const) {
            const planned = files.find((f) => f.path === path)
            if (planned?.content) {
              planned.content = stampTranslator(
                planned.content,
                translatorDisplay
              )
              delete planned.sha
              continue
            }
            if (!file) continue
            const current = file.content.replace(/\s/g, '')
            const content = stampTranslator(current, translatorDisplay)
            if (content !== current) files.push({ path, content })
          }
        }
        if (
          (sha || generate) &&
          (projectRecordTracks(record, tr, pr) || generate)
        )
          files.push(recordFile(title, record))
        if (!patch) return { files }
        return {
          files,
          async sync(check: Check) {
            const latest = await wrapper.getIssue(WORK_OWNER, WORK_REPO, number)
            const changes = verifyIssue(latest, item)
            if (!changes) return
            check()
            await wrapper.updateIssue(WORK_OWNER, WORK_REPO, number, changes)
          },
        }
      }
    },
    progress,
    isCurrent
  )
}
