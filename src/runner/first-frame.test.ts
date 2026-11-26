import { expect, test } from "bun:test"
import { awaitFirstFrame } from "./first-frame"

// A screencast whose first capture was dropped: its frame comes only once the
// page has been repainted.
const droppedCapture = () => {
  let deliver: (time: number) => void = () => {}

  const frame = new Promise<number>((resolve) => {
    deliver = resolve
  })

  const repaints: number[] = []

  return {
    frame,
    repaints,
    repaint: async (count: number) => {
      repaints.push(count)
      deliver(42)
    },
  }
}

test("a dropped first capture is recovered by repainting the page", async () => {
  const screencast = droppedCapture()

  expect(
    await awaitFirstFrame(screencast.frame, screencast.repaint, { timeout: 5_000, interval: 1 }),
  ).toBe(42)
  expect(screencast.repaints).toEqual([1])
})

test("a first frame that comes on its own is not repainted for", async () => {
  const repaints: number[] = []

  expect(
    await awaitFirstFrame(
      Promise.resolve(7),
      async (count) => {
        repaints.push(count)
      },
      { timeout: 5_000, interval: 1 },
    ),
  ).toBe(7)
  expect(repaints).toEqual([])
})

test("a page that sends nothing even repainted still fails within the timeout", async () => {
  const repaints: number[] = []

  await expect(
    awaitFirstFrame(
      new Promise<number>(() => {}),
      async (count) => {
        repaints.push(count)
      },
      { timeout: 20, interval: 1 },
    ),
  ).rejects.toThrow("No recording frame received")
  expect(repaints.length).toBeGreaterThan(0)
})
