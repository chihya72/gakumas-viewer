// Keep requests in flight without starting hundreds of them on a cross-page selection.
// A failed task stops new work and waits for the other workers before rejecting.
export async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length)
  let next = 0
  let failure: { error: unknown } | undefined
  async function worker() {
    while (!failure && next < items.length) {
      const index = next++
      try {
        results[index] = await fn(items[index], index)
      } catch (error) {
        failure ??= { error }
      }
    }
  }
  const count = Math.min(items.length, Math.max(1, Math.floor(limit)))
  await Promise.all(Array.from({ length: count }, worker))
  if (failure) throw failure.error
  return results
}
