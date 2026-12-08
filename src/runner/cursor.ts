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

export interface CursorStyle {
  readonly color: string
  readonly outline: string
  readonly size: number
  readonly style: string
  readonly arrow: string
}

/**
 * The style sheet that restyles Playwright's cursor: an element 14 by 21 px
 * holding an SVG arrow whose tip, the top left corner, is the action point.
 * `:host` outranks Playwright's own rule for the element, and any rule
 * outranks the arrow's fill and stroke attributes, so nothing here needs
 * `!important` and a project's own declarations, which come last, win.
 */
export const cursorCss = (cursor: CursorStyle): string =>
  `:host x-pw-action-cursor{width:${14 * cursor.size}px;height:${21 * cursor.size}px;` +
  `filter:drop-shadow(0 1px 2px rgba(0,0,0,.35));${cursor.style}}` +
  `:host x-pw-action-cursor path{fill:${cursor.color};stroke:${cursor.outline};${cursor.arrow}}`

interface PaneNode {
  readonly nodeName: string
  readonly children?: readonly PaneNode[]
  readonly shadowRoots?: readonly { readonly backendNodeId: number }[]
}

const pane = (root: PaneNode): PaneNode | undefined =>
  root.children
    ?.find((node) => node.nodeName === "HTML")
    ?.children?.find((node) => node.nodeName === "X-PW-GLASS")

/**
 * Style the recording's cursor, and keep it styled.
 *
 * Playwright offers the cursor as it is or not at all. It draws it inside its
 * pane (`x-pw-glass`, behind a closed shadow root), builds a new pane on each
 * document and after each clearing, and tells nobody. So this watches the
 * page's top-level elements over CDP, which does see that shadow root, and
 * adds `css` to every pane that appears. The style sheet lives in the pane
 * and leaves the page with it.
 *
 * Cosmetic and best effort, like everything about the cursor: where
 * Playwright's layout differs the arrow keeps its stock look, and a frame or
 * two can show that look before a new pane is styled. Returns how to stop.
 */
export const followCursor = async (page: Page, css: string): Promise<() => void> => {
  const session = await page.context().newCDPSession(page)

  const style = async (node: PaneNode | undefined) => {
    const shadow = node?.shadowRoots?.[0]

    if (!shadow) return

    const { object } = await session.send("DOM.resolveNode", {
      backendNodeId: shadow.backendNodeId,
    })

    if (object.objectId === undefined) return

    await session.send("Runtime.callFunctionOn", {
      objectId: object.objectId,
      functionDeclaration: `function (css) {
        if (this.querySelector("style[data-proof-cursor]")) return
        const style = this.ownerDocument.createElement("style")
        style.setAttribute("data-proof-cursor", "")
        style.textContent = css
        this.appendChild(style)
      }`,
      arguments: [{ value: css }],
    })
  }

  // Asking for the document also subscribes to its top-level insertions.
  const scan = async () => {
    const { root } = await session.send("DOM.getDocument", { depth: 2, pierce: true })

    await style(pane(root))
  }

  const quietly = (work: Promise<void>) => {
    work.catch(() => {
      // The cursor keeps its stock look.
    })
  }

  session.on("DOM.childNodeInserted", ({ node }) => {
    if (node.nodeName === "X-PW-GLASS") quietly(style(node))
  })
  session.on("DOM.documentUpdated", () => {
    quietly(scan())
  })

  const stop = () => {
    quietly(session.detach())
  }

  try {
    await session.send("DOM.enable")
    await scan()
  } catch (error) {
    stop()

    throw error
  }

  return stop
}
