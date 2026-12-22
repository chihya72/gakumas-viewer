import assert from 'node:assert/strict'
import { join } from 'node:path'
import { build } from 'esbuild'

// Run the real listIssues method with a local Octokit stand-in. No API calls.
const result = await build({
  entryPoints: [join('src', 'helper', 'auth.ts')],
  bundle: true,
  write: false,
  format: 'esm',
  define: { 'import.meta.env': '{}' },
  plugins: [{
    name: 'mock-network',
    setup(plugin) {
      plugin.onResolve({ filter: /^(https:|axios$)/ }, ({ path }) => ({
        path, namespace: 'mock',
      }))
      plugin.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({
        contents: 'export class Octokit {}; export default {}',
      }))
    },
  }],
})
const { OctokitWrapper } = await import(
  'data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].contents).toString('base64')
)

const rows = Array.from({ length: 656 }, (_, i) => ({ number: 656 - i }))
async function list(items, { links = true, failAt = 0 } = {}) {
  const wrapper = new OctokitWrapper('mock')
  const requests = []
  const last = Math.ceil(items.length / 100)
  let active = 0
  let peak = 0
  wrapper.request = async (route, options) => {
    assert.equal(route, 'GET /repos/{owner}/{repo}/issues')
    const { page, _cb, headers, ...query } = options
    assert.deepEqual(query, {
      owner: 'test', repo: 'fixture', state: 'all', labels: 'work', per_page: 100,
    })
    assert.equal(_cb, requests[0]?._cb ?? _cb)
    assert.ok(_cb)
    assert.equal(headers, wrapper.headers)
    requests.push(options)
    peak = Math.max(peak, ++active)
    // Force out-of-order completions.
    await new Promise((resolve) => setTimeout(resolve, page === 2 ? 10 : 0))
    active--
    if (page === failAt) throw new Error('rate limit')
    const link = page < last
      ? '<https://example.org/?page=' + (page + 1) + '>; rel="next", ' +
        '<https://example.org/?per_page=100&page=' + last + '&state=all>; rel="last"'
      : '<https://example.org/?page=1>; rel="first"'
    return {
      headers: links ? { link } : {},
      data: items.slice((page - 1) * 100, page * 100),
    }
  }
  const data = await wrapper.listIssues('test', 'fixture', { state: 'all', labels: 'work' })
  assert.equal(active, 0)
  return { data, peak, pages: requests.map((r) => r.page) }
}

const loaded = await list(rows)
assert.deepEqual(loaded.data, rows)
assert.equal(loaded.peak, 4)
assert.deepEqual(loaded.pages, [1, 2, 3, 4, 5, 6, 7])
assert.deepEqual((await list(rows.slice(0, 300))).pages, [1, 2, 3])
assert.deepEqual((await list([])).pages, [1])
const fallback = await list(rows.slice(0, 400), { links: false })
assert.deepEqual(fallback.data, rows.slice(0, 400))
assert.equal(fallback.peak, 2)
assert.deepEqual(fallback.pages, [1, 2, 3, 4, 5])
const overlap = [...rows.slice(0, 100), ...rows.slice(99)]
assert.deepEqual((await list(overlap)).data, rows)
await assert.rejects(list(rows, { failAt: 4 }), /rate limit/)
console.log('Issue pages passed: 656 issues, 7 pages, peak 4, fallback, overlap and failure.')
