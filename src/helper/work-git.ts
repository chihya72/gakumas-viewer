import { mapConcurrent } from './concurrent'

export interface GitTarget {
  owner: string
  repo: string
  branch: string
}

export interface BranchHead {
  sha: string
  tree: string
}

export type TreeEntry =
  | { path: string; content: string }
  | { path: string; sha: string | null }

// Read commit and tree together, bypassing stale responses from the API proxy.
export async function readBranchHead(
  wrapper: any,
  target: GitTarget
): Promise<BranchHead> {
  const { data } = await wrapper.request(
    'GET /repos/{owner}/{repo}/branches/{branch}',
    { ...target, _cb: Date.now(), headers: wrapper.headers }
  )
  const sha = data.commit.sha
  const tree = data.commit.commit.tree.sha
  if (!sha || !tree) throw new Error('未能读取工作分支最新版本')
  return { sha, tree }
}

export async function createTextCommit(
  wrapper: any,
  target: GitTarget,
  head: BranchHead,
  entries: TreeEntry[],
  message: string
): Promise<string> {
  const { owner, repo } = target
  const headers = wrapper.headers
  // A cross-page TXT replacement can exceed tens of MB. Build the tree in
  // chunks on top of the previous tree, publishing only the final commit.
  const encoder = new TextEncoder()
  const chunks: TreeEntry[][] = [[]]
  let size = 0
  for (const entry of entries) {
    const bytes = encoder.encode(JSON.stringify(entry)).length + 64
    if (size && size + bytes > 4 * 1024 * 1024) {
      chunks.push([])
      size = 0
    }
    chunks[chunks.length - 1].push(entry)
    size += bytes
  }
  let treeSha = head.tree
  for (const chunk of chunks) {
    const { data } = await wrapper.request(
      'POST /repos/{owner}/{repo}/git/trees',
      {
        owner,
        repo,
        headers,
        base_tree: treeSha,
        tree: chunk.map((entry) => ({
          mode: '100644',
          type: 'blob',
          ...entry,
        })),
      }
    )
    treeSha = data.sha
  }
  const { data: commit } = await wrapper.request(
    'POST /repos/{owner}/{repo}/git/commits',
    { owner, repo, headers, message, tree: treeSha, parents: [head.sha] }
  )
  return commit.sha
}

export async function advanceBranch(
  wrapper: any,
  { owner, repo, branch }: GitTarget,
  sha: string
): Promise<void> {
  await wrapper.request('PATCH /repos/{owner}/{repo}/git/refs/{ref}', {
    owner,
    repo,
    ref: `heads/${branch}`,
    sha,
    force: false,
    headers: wrapper.headers,
  })
}

// Existing workbench callers pass base64 CSV/JSON/TXT. Reuse an existing
// blob for the previous version's backup, and preserve a leading UTF-8 BOM.
export type WorkFile = { path: string; content: string | null; sha?: string }

function textEntry({ path, content, sha }: WorkFile): TreeEntry {
  if (sha) return { path, sha }
  if (content === null) return { path, sha: null }
  const binary = atob(content)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
  return {
    path,
    content: new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(
      bytes
    ),
  }
}

async function fileVersion(
  wrapper: any,
  target: GitTarget,
  ref: string,
  path: string
) {
  try {
    const file = await wrapper.getContent(target.owner, target.repo, ref, path)
    return file.sha
  } catch (e: any) {
    if ((e?.status ?? e?.response?.status) === 404) return null
    throw e
  }
}

export async function commitTextFiles(
  wrapper: any,
  target: GitTarget,
  message: string,
  files: WorkFile[],
  initialHead?: BranchHead,
  retriesLeft = 3
): Promise<string> {
  if (!files.length) throw new Error('没有要提交的文件')
  const unique = new Map(files.map((file) => [file.path, file]))
  const entries = [...unique.values()].map(textEntry)
  let head = initialHead || (await readBranchHead(wrapper, target))
  for (;;) {
    const sha = await createTextCommit(wrapper, target, head, entries, message)
    try {
      await advanceBranch(wrapper, target, sha)
      return sha
    } catch (e: any) {
      const status = e?.status ?? e?.response?.status
      if ((status !== 409 && status !== 422) || retriesLeft-- <= 0) throw e
      const latest = await readBranchHead(wrapper, target)
      if (latest.sha === head.sha) throw e
      // Rebuild only on the exact commit that we compared. Reading HEAD again
      // after comparison could overwrite a second, intervening change.
      const { data: diff } = await wrapper.request(
        'GET /repos/{owner}/{repo}/compare/{basehead}',
        {
          owner: target.owner,
          repo: target.repo,
          basehead: `${head.sha}...${latest.sha}`,
          headers: wrapper.headers,
        }
      )
      // GitHub compare only lists the first 300 changed paths. A large import
      // could hide a change to our file. Compare the actual versions in that case.
      const clash: string[] = []
      if (
        !diff.files ||
        diff.files.length >= 300 ||
        diff.status === 'diverged' ||
        diff.status === 'behind'
      ) {
        const changed = await mapConcurrent(
          [...unique.keys()],
          5,
          async (path) => {
            const [before, after] = await Promise.all([
              fileVersion(wrapper, target, head.sha, path),
              fileVersion(wrapper, target, latest.sha, path),
            ])
            return before !== after ? path : ''
          }
        )
        clash.push(...changed.filter(Boolean))
      } else {
        for (const file of diff.files) {
          if (unique.has(file.filename)) clash.push(file.filename)
          if (unique.has(file.previous_filename))
            clash.push(file.previous_filename)
        }
      }
      if (clash.length)
        throw new Error(
          '这些文件已被其他人改动，请刷新后重试：\n' +
            clash.slice(0, 5).join('\n')
        )
      head = latest
    }
  }
}
