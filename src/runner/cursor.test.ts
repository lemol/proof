import { expect, test } from "bun:test"
import type { Page } from "playwright"
import { cursorPoint, restoreCursor } from "./cursor"

const page = (screencast: unknown): Page =>
  ({ _connection: { toImpl: () => ({ screencast }) } }) as unknown as Page

test("the cursor's resting point is read from the screencast", () => {
  expect(cursorPoint(page({ _cursorPoint: { x: 12, y: 34 } }))).toEqual({ x: 12, y: 34 })
  expect(cursorPoint(page({}))).toBeUndefined()
  expect(cursorPoint(page({ _cursorPoint: "elsewhere" }))).toBeUndefined()
  expect(cursorPoint({} as Page)).toBeUndefined()
  expect(
    cursorPoint({
      _connection: {
        toImpl: () => {
          throw new Error("disposed")
        },
      },
    } as unknown as Page),
  ).toBeUndefined()
})

test("the cursor returns to its point, and the next action travels from there", async () => {
  const restored: unknown[] = []
  const screencast = {
    _cursorPoint: undefined as unknown,
    _restoreCursor: async (point: unknown) => {
      restored.push(point)
    },
  }

  await restoreCursor(page(screencast), { x: 12, y: 34 }, 1000)

  expect(restored).toEqual([{ x: 12, y: 34 }])
  expect(screencast._cursorPoint).toEqual({ x: 12, y: 34 })
})

test("no pointer action yet means there is no cursor to restore", async () => {
  let called = false

  await restoreCursor(
    page({
      _restoreCursor: async () => {
        called = true
      },
    }),
    undefined,
    1000,
  )

  expect(called).toBe(false)
})

test("an unknown Playwright layout, a rejection or a stall never fails the proof", async () => {
  const point = { x: 1, y: 2 }

  await restoreCursor({} as Page, point, 1000)
  await restoreCursor(page(undefined), point, 1000)
  await restoreCursor(page({}), point, 1000)
  await restoreCursor(
    page({
      _restoreCursor: async () => {
        throw new Error("page closed")
      },
    }),
    point,
    1000,
  )

  const started = performance.now()

  await restoreCursor(page({ _restoreCursor: () => new Promise<void>(() => {}) }), point, 50)

  expect(performance.now() - started).toBeLessThan(1000)
})
