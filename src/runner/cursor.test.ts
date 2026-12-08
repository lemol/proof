import { expect, test } from "bun:test"
import type { Page } from "playwright"
import { cursorCss, cursorPoint, followCursor, restoreCursor } from "./cursor"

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

const look = { color: "#d97757", outline: "#ffffff", size: 2, style: "", arrow: "" }

test("the cursor's style sheet sizes the arrow from its tip and colors it", () => {
  expect(cursorCss(look)).toBe(
    ":host x-pw-action-cursor{width:28px;height:42px;filter:drop-shadow(0 1px 2px rgba(0,0,0,.35));}" +
      ":host x-pw-action-cursor path{fill:#d97757;stroke:#ffffff;}",
  )
})

test("a project's own declarations come last in each rule, so they win", () => {
  const css = cursorCss({ ...look, size: 1.5, style: "filter:none", arrow: "fill:url(#g)" })

  expect(css).toContain("width:21px;height:31.5px;")
  expect(css).toContain("rgba(0,0,0,.35));filter:none}")
  expect(css).toContain("fill:#d97757;stroke:#ffffff;fill:url(#g)}")
})

// A CDP session over a page whose top-level elements are `children`.
const inspected = (children: () => unknown[], fail?: string) => {
  const sent: string[] = []
  const styled: unknown[] = []
  const listeners = new Map<string, (event: never) => void>()
  let detached = false
  const session = {
    on: (event: string, listener: (event: never) => void) => {
      listeners.set(event, listener)
    },
    send: async (method: string, parameters?: Record<string, unknown>) => {
      sent.push(method)

      if (method === fail) throw new Error(`${method} failed`)

      if (method === "DOM.getDocument") {
        return {
          root: { nodeName: "#document", children: [{ nodeName: "HTML", children: children() }] },
        }
      }

      if (method === "DOM.resolveNode") {
        return { object: { objectId: `shadow-${String(parameters?.["backendNodeId"])}` } }
      }

      if (method === "Runtime.callFunctionOn") styled.push(parameters)

      return {}
    },
    detach: async () => {
      detached = true
    },
  }

  const page = { context: () => ({ newCDPSession: async () => session }) } as unknown as Page

  return {
    page,
    sent,
    styled,
    emit: (event: string, payload: unknown) => listeners.get(event)?.(payload as never),
    detached: () => detached,
  }
}

const glass = (backendNodeId: number) => ({
  nodeName: "X-PW-GLASS",
  shadowRoots: [{ backendNodeId }],
})

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

test("the pane that is there gets the style sheet, and so does each one that appears", async () => {
  let current = [{ nodeName: "HEAD" }, { nodeName: "BODY" }, glass(7)]
  const browser = inspected(() => current)
  const stop = await followCursor(browser.page, "css")

  expect(browser.sent.slice(0, 2)).toEqual(["DOM.enable", "DOM.getDocument"])
  expect(browser.styled).toHaveLength(1)
  expect(browser.styled[0]).toMatchObject({ objectId: "shadow-7", arguments: [{ value: "css" }] })

  // Proof cleared the pane for a screenshot, and Playwright drew a new one.
  browser.emit("DOM.childNodeInserted", { node: glass(8) })
  browser.emit("DOM.childNodeInserted", { node: { nodeName: "DIV" } })
  await settled()

  expect(browser.styled.map((call) => (call as { objectId: string }).objectId)).toEqual([
    "shadow-7",
    "shadow-8",
  ])

  // A navigation brought a new document, with its own pane.
  current = [{ nodeName: "HEAD" }, glass(9)]
  browser.emit("DOM.documentUpdated", {})
  await settled()

  expect(browser.styled).toHaveLength(3)
  expect(browser.detached()).toBe(false)

  stop()

  expect(browser.detached()).toBe(true)
})

test("a page without a pane is watched, not styled", async () => {
  const browser = inspected(() => [{ nodeName: "HEAD" }, { nodeName: "BODY" }])

  await followCursor(browser.page, "css")

  expect(browser.styled).toEqual([])
})

test("a pane that cannot be styled later leaves the stock cursor and no error", async () => {
  const browser = inspected(() => [], "DOM.resolveNode")

  await followCursor(browser.page, "css")
  browser.emit("DOM.childNodeInserted", { node: glass(8) })
  await settled()

  expect(browser.styled).toEqual([])
})

test("a browser that refuses to be watched releases its session", async () => {
  const browser = inspected(() => [], "DOM.enable")

  expect(
    await followCursor(browser.page, "css").catch((cause: unknown) => String(cause)),
  ).toContain("DOM.enable failed")
  expect(browser.detached()).toBe(true)
})
