import type { Page } from "playwright"
import { evaluateIsolated } from "./render"

const sleep = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })

/**
 * Wait for a call that only dresses the recording, until `deadline` on the
 * monotonic clock at most. Playwright gives these calls no timeout of their
 * own, and one that fails or stalls is not the proof's failure.
 */
export const cosmetic = async (work: () => Promise<unknown>, deadline: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    await Promise.race([
      work(),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, Math.max(0, deadline - performance.now()))
      }),
    ])
  } catch {
    // The recording goes on without this decoration.
  } finally {
    clearTimeout(timer)
  }
}

/**
 * Whether Playwright's pane is in the page. Its cursor, action marks and
 * overlays all live in that one element (`x-pw-glass` on 1.64 and 1.65).
 */
export const decorated = async (page: Page, timeout: number): Promise<boolean> =>
  (await evaluateIsolated(
    page,
    "document.querySelector('x-pw-glass') !== null",
    timeout,
    "Recording decoration check",
  )) === true

export interface Undecorate {
  /** Calls that remove what was drawn, in order; each is cosmetic. */
  readonly clear: readonly (() => Promise<unknown>)[]
  /** Remove whatever is still drawn. */
  readonly again: () => Promise<unknown>
  readonly present: (timeout: number) => Promise<boolean>
  readonly closed: () => boolean
  readonly timeout: number
}

/**
 * Leave nothing of the recording in the page before its screenshot.
 *
 * A call that clears the decorations can resolve having cleared nothing:
 * Playwright skips a frame that is navigating and swallows the error. So the
 * page itself is asked, and cleared again until it is clean. A page that is
 * still decorated after `timeout` rejects: a screenshot carrying the cursor
 * would not be evidence of the app.
 */
export const undecorate = async (options: Undecorate): Promise<void> => {
  const deadline = performance.now() + options.timeout

  for (const clear of options.clear) await cosmetic(clear, deadline)

  for (;;) {
    // The screenshot reports a closed page.
    if (options.closed()) return

    let cause: unknown

    try {
      // Asked at least once in earnest, even when clearing used the time up.
      if (!(await options.present(Math.max(250, deadline - performance.now())))) return
    } catch (error) {
      cause = error
    }

    if (performance.now() >= deadline) {
      throw new Error("The recording's decorations could not be cleared before the screenshot", {
        cause,
      })
    }

    await cosmetic(options.again, deadline)
    await sleep(50)
  }
}
