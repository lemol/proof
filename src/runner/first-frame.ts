/**
 * Wait for a screencast's first frame, repainting the page until it comes.
 *
 * Chromium answers `Page.startScreencast` by capturing the page's current
 * frame, and after that sends a frame only when the page paints. Under load
 * that first capture is sometimes dropped, and a scenario's page is still the
 * idle blank page, which never paints again: no frame would come however long
 * the wait. Every `interval` without one, `repaint` changes a pixel so Chromium
 * has a new frame to send. A healthy start gets its frame before the first
 * repaint and records nothing different.
 */
export const awaitFirstFrame = async (
  frame: Promise<number>,
  repaint: (count: number) => Promise<unknown>,
  options: { readonly timeout: number; readonly interval: number },
): Promise<number> => {
  const timers = new Set<ReturnType<typeof setTimeout>>()
  let settled = false

  const sleep = (milliseconds: number) =>
    new Promise<false>((resolve) => {
      const timer = setTimeout(() => {
        timers.delete(timer)
        resolve(false)
      }, milliseconds)

      timers.add(timer)
    })

  const arrived = frame.then(() => true)

  const nudge = async (): Promise<number> => {
    for (let count = 1; !(await Promise.race([arrived, sleep(options.interval)])); count++) {
      if (settled) break

      await repaint(count)
    }

    return await frame
  }

  const expired = sleep(options.timeout).then(() => {
    throw new Error("No recording frame received")
  })

  try {
    return await Promise.race([frame, nudge(), expired])
  } finally {
    settled = true

    for (const timer of timers) clearTimeout(timer)
  }
}

/**
 * The recording's origin on the monotonic clock: when its first frame was
 * presented, not when that frame reached this process. `timestamp` is the
 * browser's wall-clock presentation time. Delivery can lag it under load;
 * a timestamp ahead of the wall clock, or a lag past `limit`, is clamped
 * rather than trusted.
 */
export const frameOrigin = (now: number, wall: number, timestamp: number, limit: number): number =>
  now - Math.min(Math.max(wall - timestamp, 0), limit)
