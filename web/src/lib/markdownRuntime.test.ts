import { afterEach, describe, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.doUnmock('./markdownRuntimeImpl')
  vi.resetModules()
})

describe('loadMarkdownRuntime', () => {
  it('一度読み込みに失敗しても、次に呼んだときは取り直す（失敗を覚えたままにしない）', async () => {
    // 動的 import の失敗を、読み込み結果を取り出す時点の失敗で模す（どちらも loading が reject する）
    let attempts = 0
    const runtimeValue = { Markdown: () => null, remarkGfm: () => undefined }
    vi.doMock('./markdownRuntimeImpl', () => ({
      get markdownRuntime() {
        attempts += 1
        if (attempts === 1) throw new Error('synthetic chunk load failure')
        return runtimeValue
      },
    }))
    vi.resetModules()
    const { loadMarkdownRuntime, getMarkdownRuntime } = await import('./markdownRuntime')

    await expect(loadMarkdownRuntime()).rejects.toThrow()
    expect(getMarkdownRuntime()).toBeNull()

    const runtime = await loadMarkdownRuntime()
    expect(runtime).toBeTruthy()
    expect(getMarkdownRuntime()).toBe(runtime)
    expect(attempts).toBe(2)
  })

  it('並行して呼ばれても取得は 1 回だけ', async () => {
    let attempts = 0
    vi.doMock('./markdownRuntimeImpl', () => {
      attempts += 1
      return { markdownRuntime: { Markdown: () => null, remarkGfm: () => undefined } }
    })
    vi.resetModules()
    const { loadMarkdownRuntime } = await import('./markdownRuntime')

    const [a, b] = await Promise.all([loadMarkdownRuntime(), loadMarkdownRuntime()])
    expect(a).toBe(b)
    expect(attempts).toBe(1)
  })
})
