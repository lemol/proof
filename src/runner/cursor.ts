import type { Page } from "playwright"

export interface Point {
  readonly x: number
  readonly y: number
}

interface ScreencastInternals {
  _cursorPoint?: Point | undefined
  readonly _restoreCursor?: (point: Point) => Promise<void>
}

// Playwright keeps where its cursor rests on the server, and offers no public
// way to read that or to draw the cursor before the next pointer action. Both
// go through its internal `toImpl` connection (verified on 1.64 and 1.65).
const internals = (page: Page): ScreencastInternals | undefined => {
  try {
    const local = page as Page & {
      _connection?: { toImpl?: (page: Page) => { screencast?: ScreencastInternals } | undefined }
    }

    return local._connection?.toImpl?.(page)?.screencast
  } catch {
    return undefined
  }
}

/** Where the recording's cursor rests, if Playwright's layout still shows it. */
export const cursorPoint = (page: Page): Point | undefined => {
  try {
    const point = internals(page)?._cursorPoint

    return typeof point?.x === "number" && typeof point.y === "number" ? point : undefined
  } catch {
    return undefined
  }
}

/**
 * Put the recording's cursor back at `point`, where it rested before a
 * screenshot cleared it, so it stays in view and the next pointer action
 * travels from there.
 *
 * It is cosmetic and best effort: when Playwright's layout changes, the
 * cursor is absent from the recording until the next pointer action, which
 * then appears at its target. It never fails a proof, and never waits past
 * `timeout`.
 */
export const restoreCursor = async (
  page: Page,
  point: Point | undefined,
  timeout: number,
): Promise<void> => {
  let timer: ReturnType<typeof setTimeout> | undefined

  try {
    const screencast = internals(page)

    if (!point || !screencast || typeof screencast._restoreCursor !== "function") return

    screencast._cursorPoint = point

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
