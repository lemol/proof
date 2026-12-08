import { expect, test } from "bun:test"
import type { Page } from "playwright"
import { restoreCursor } from "./cursor"

const page = (screencast: unknown): Page =>
  ({ _connection: { toImpl: () => ({ screencast }) } }) as unknown as Page

test("the cursor returns to the last pointer action's point", async () => {
  const restored: unknown[] = []

  await restoreCursor(
    page({
      _cursorPoint: { x: 12, y: 34 },
      _restoreCursor: async (point: unknown) => {
        restored.push(point)
      },
    }),
    1000,
  )

  expect(restored).toEqual([{ x: 12, y: 34 }])
})

test("no pointer action yet means there is no cursor to restore", async () => {
  let called = false

  await restoreCursor(
    page({
      _restoreCursor: async () => {
        called = true
      },
    }),
    1000,
  )

  expect(called).toBe(false)
})

test("an unknown Playwright layout, a rejection or a stall never fails the proof", async () => {
  await restoreCursor({} as Page, 1000)
  await restoreCursor(page(undefined), 1000)
  await restoreCursor(page({ _cursorPoint: { x: 1, y: 2 } }), 1000)
  await restoreCursor(
    page({
      _cursorPoint: { x: 1, y: 2 },
      _restoreCursor: async () => {
        throw new Error("page closed")
      },
    }),
    1000,
  )

  const started = performance.now()

  await restoreCursor(
    page({ _cursorPoint: { x: 1, y: 2 }, _restoreCursor: () => new Promise<void>(() => {}) }),
    50,
  )

  expect(performance.now() - started).toBeLessThan(1000)
})
