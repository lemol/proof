import type { Page } from "playwright"

/**
 * Evaluate in a realm of the page that neither the app nor Playwright's own
 * scripts share. It sees the same DOM, uses Chromium's native schedulers even
 * when a scenario pauses or replaces the application's clock functions, and
 * does not wait for a navigation the page has started.
 */
export const evaluateIsolated = async (
  page: Page,
  expression: string,
  timeout: number,
  purpose: string,
): Promise<unknown> => {
  const session = await page.context().newCDPSession(page)
  let timer: ReturnType<typeof setTimeout> | undefined
  let expired = false

  try {
    return await Promise.race([
      (async () => {
        const { frameTree } = await session.send("Page.getFrameTree")
        const { executionContextId } = await session.send("Page.createIsolatedWorld", {
          frameId: frameTree.frame.id,
          worldName: "proof-renderer",
        })

        const result = await session.send("Runtime.evaluate", {
          contextId: executionContextId,
          expression,
          awaitPromise: true,
          returnByValue: true,
        })

        if (result.exceptionDetails) throw new Error(`${purpose} failed`)

        return result.result.value as unknown
      })(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          expired = true
          reject(new Error(`${purpose} timed out`))
        }, timeout)
      }),
    ])
  } finally {
    clearTimeout(timer)

    // A page that did not answer in time keeps its detach waiting as well;
    // closing the context releases the session.
    if (expired) void session.detach().catch(() => {})
    else await session.detach()
  }
}

export const renderFrame = async (page: Page, timeout: number): Promise<void> => {
  await evaluateIsolated(
    page,
    "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true))))",
    timeout,
    "Renderer frame wait",
  )
}
