import type { Page } from "playwright"

interface ScreencastInternals {
  readonly _cursorPoint?: { readonly x: number; readonly y: number }
  readonly _restoreCursor?: (point: { readonly x: number; readonly y: number }) => Promise<void>
}

/**
 * Put the recording's cursor back where the last pointer action left it.
 *
 * Playwright draws its cursor in the page, so a step's screenshot is taken
 * with those decorations cleared (`page.hideHighlight()`); Playwright would
 * then draw the cursor again only when the next pointer action starts.
 * There is no public call for drawing it sooner, so this reaches the
 * screencast through Playwright's internal `toImpl` connection (verified on
 * 1.64 and 1.65). It is cosmetic and best effort: when that layout changes
 * the cursor is simply absent from the recording between two steps. It never
 * fails a proof, and never waits past `timeout`.
 */
export const restoreCursor = async (page: Page, timeout: number): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const local = page as Page & {
      _connection?: { toImpl?: (page: Page) => { screencast?: ScreencastInternals } | undefined }
    }

    const screencast = local._connection?.toImpl?.(page)?.screencast
    const point = screencast?._cursorPoint

    if (!point || typeof screencast?._restoreCursor !== "function") return

    await Promise.race([
      screencast._restoreCursor(point),
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, timeout)
      }),
    ])
  } catch {
    // The recording goes on without a cursor until the next pointer action.
  } finally {
    clearTimeout(timer)
  }
}
