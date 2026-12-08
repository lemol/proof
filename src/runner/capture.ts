import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { BrowserContext } from "playwright"
import sharp from "sharp"
import type { ScenarioProof, StepProof } from "../manifest"
import { caption, type Caption } from "./caption"
import { writeChapters } from "./chapters"
import type { Configuration } from "./config"
import { cursorCss, cursorPoint, followCursor, restoreCursor } from "./cursor"
import { cosmetic, decorated, undecorate } from "./decorations"
import { combineErrors, diagnostic } from "./errors"
import { awaitFirstFrame, frameOrigin } from "./first-frame"
import { renderFrame } from "./render"
import type { Scenario } from "./types"
import { setRecording } from "./typing"

// Smooth enough for the cursor's travel, at a modest encoding cost.
const FPS = 30

// How the recording marks an input action: where it lands, the element it
// targets and what Playwright calls it. All three fade out before it lands.
const decorations = {
  point:
    "width: 28px; height: 28px; border-radius: 50%; background: rgba(255, 106, 0, .28); outline: 2px solid rgba(255, 106, 0, .8)",
  highlight:
    "outline: 2px solid rgba(10, 132, 255, .9); outline-offset: 2px; border-radius: 4px; background: rgba(10, 132, 255, .08)",
  title: "font: 13px/1.4 ui-monospace, SFMono-Regular, Menlo, monospace; padding: 4px 8px",
}

const pause = (milliseconds: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, milliseconds)
  })

export const captureScenario = async (
  context: BrowserContext,
  scenario: Scenario,
  ordinal: number,
  config: Configuration,
): Promise<ScenarioProof> => {
  const prefix = `scenario-${String(ordinal).padStart(3, "0")}`
  const folder = join(config.directory, prefix)
  const cleanups: (() => Promise<void>)[] = []
  const steps: StepProof[] = []
  const cues: { action: string; end: number }[] = []
  const recorded = scenario.video !== false
  const captioned = recorded && config.pace.chapter > 0
  // Before each click, fill and key press lands, its target is marked and a
  // cursor travels to a pointer action, so a person watching sees where it acts.
  const annotations = {
    duration: config.pace.action,
    cursor: "pointer",
    style: decorations,
  } as const

  let primary: { error: unknown } | undefined
  let origin = performance.now()

  await mkdir(folder)

  try {
    const page = await context.newPage()

    await page.clock.setFixedTime(config.fixedTime)

    if (recorded) {
      let resolveFirst: (time: number) => void = () => {}
      let seenFirst = false
      const firstFrame = new Promise<number>((resolve) => {
        resolveFirst = resolve
      })

      await page.screencast.start({
        path: join(folder, "video.webm"),
        size: scenario.viewport ?? config.viewport,
        fps: FPS,
        onFrame: (frame) => {
          if (!seenFirst) {
            seenFirst = true
            resolveFirst(
              frameOrigin(performance.now(), Date.now(), frame.timestamp, config.timeout),
            )
          }
        },
      })
      cleanups.push(() => page.screencast.stop())

      // The blank page's default background, flipped to near-white and back,
      // is a pixel change that touches neither its DOM nor the app.
      const session = await context.newCDPSession(page)

      try {
        origin = await awaitFirstFrame(
          firstFrame,
          (count) =>
            session.send(
              "Emulation.setDefaultBackgroundColorOverride",
              count % 2 === 1 ? { color: { r: 254, g: 254, b: 254, a: 1 } } : {},
            ),
          { timeout: config.timeout, interval: 250 },
        )

        await session.send("Emulation.setDefaultBackgroundColorOverride", {})
      } finally {
        await session.detach()
      }

      if (config.pace.action > 0) {
        await page.screencast.showActions(annotations)

        // The cursor takes the project's look wherever Playwright draws it.
        let unfollow = () => {}

        cleanups.push(async () => unfollow())
        await cosmetic(
          async () => {
            unfollow = await followCursor(page, cursorCss(config.cursor))
          },
          performance.now() + Math.min(config.timeout, 1000),
        )
      }

      setRecording(page, {
        key: config.pace.key,
        unpaced: async (run) => {
          if (config.pace.action === 0) return await run()

          await page.screencast.showActions({ ...annotations, duration: 0 })

          try {
            return await run()
          } finally {
            await page.screencast.showActions(annotations)
          }
        },
      })
    }

    // Start video first: tracing otherwise establishes an 800px screencast
    // that takes precedence over the requested recording viewport.
    await context.tracing.start({ screenshots: true, snapshots: true, sources: false })
    cleanups.push(() => context.tracing.stop({ path: join(folder, "trace.zip") }))

    // One caption at a time; the next one is drawn before the last is removed.
    // Playwright gives these calls no timeout, and a page that is navigating
    // or busy can keep them waiting, so each is bounded.
    let shown: { dispose: () => Promise<void> } | undefined

    const show = async (step: Caption) => {
      const deadline = performance.now() + config.timeout
      const previous = shown
      const drawing = page.screencast.showOverlay(caption(step))
      let drawn: typeof shown

      await cosmetic(async () => {
        drawn = await drawing
      }, deadline)

      shown = drawn

      // A caption drawn too late is removed as soon as it arrives.
      if (!drawn) void drawing.then((late) => late.dispose()).catch(() => {})

      if (previous) await cosmetic(() => previous.dispose(), deadline)
    }

    for (const [index, action] of scenario.actions.entries()) {
      await context.tracing.group(action.name)

      try {
        const step = {
          ordinal: index + 1,
          total: scenario.actions.length,
          action: action.name,
          ...(action.expected !== undefined ? { expected: action.expected } : {}),
        }

        // Name the step in a corner and give a person time to read it. The
        // page stays in view: the action then plays under its caption. A
        // page that has not navigated yet shows nothing worth the wait.
        if (captioned) {
          await show({ ...step, state: "running" })

          if (page.url() !== "about:blank") await pause(config.pace.chapter)
        }

        let failure: { error: unknown } | undefined

        try {
          await action.run(page)
        } catch (error) {
          failure = { error }
        }

        // The caption, the cursor and the action marks are drawn in the page.
        // Clear them all, so the screenshot shows the app and nothing else.
        const rest = recorded ? cursorPoint(page) : undefined

        if (recorded) {
          const current = shown

          shown = undefined

          await undecorate({
            clear: [
              // First, so that Playwright stops drawing the cursor again on
              // each document a navigation brings.
              () => page.screencast.hideActions(),
              // An overlay call waits for the page's current document and
              // for what Playwright had already queued on it, such as the
              // cursor of a navigation that has just committed.
              () =>
                current
                  ? current.dispose()
                  : page.screencast.showOverlay("").then((overlay) => overlay.dispose()),
              () => page.hideHighlight(),
            ],
            again: () => page.hideHighlight(),
            present: (timeout) => decorated(page, timeout),
            closed: () => page.isClosed(),
            timeout: config.timeout,
          })
        }

        const screenshot = `${prefix}/step-${String(index + 1).padStart(3, "0")}.webp`
        const png = await page.screenshot({
          type: "png",
          animations: "disabled",
          caret: "hide",
          scale: "css",
          mask: (scenario.masks ?? []).map((selector) => page.locator(selector)),
          timeout: config.timeout,
        })

        await sharp(png).webp({ lossless: true }).toFile(join(config.directory, screenshot))

        // The screenshot can finish before its state is delivered to the
        // recorder. Flush native renderer frames before closing the step.
        // The recording origin is when its first frame was presented.
        await renderFrame(page, config.timeout)

        const at = Math.max(
          steps.at(-1)?.at ?? 0.001,
          Math.round(performance.now() - origin) / 1000,
        )

        steps.push({
          action: action.name,
          outcome: failure ? "failed" : "passed",
          screenshot,
          at,
          ...(action.expected !== undefined ? { expected: action.expected } : {}),
          ...(failure ? { error: diagnostic(failure.error) } : {}),
        })

        if (recorded) {
          if (config.pace.action > 0) {
            const deadline = performance.now() + Math.min(config.timeout, 1000)

            await cosmetic(() => page.screencast.showActions(annotations), deadline)
            await restoreCursor(page, rest, Math.max(1, deadline - performance.now()))
          }

          if (captioned) {
            await show({
              ...step,
              state: failure ? "failed" : "passed",
              ...(failure ? { error: diagnostic(failure.error) } : {}),
            })
          }

          // Hold the captured state and its outcome on the recording, so a
          // person can read them; the step's chapter ends after the hold.
          if (config.pace.hold > 0) await pause(config.pace.hold)
        }

        cues.push({
          action: action.name,
          end: Math.max(at, Math.round(performance.now() - origin) / 1000),
        })

        if (failure) break
      } finally {
        await context.tracing.groupEnd()
      }
    }
  } catch (error) {
    primary = { error }
  }

  const cleanupErrors: unknown[] = []

  for (const close of cleanups.toReversed()) {
    try {
      await close()
    } catch (error) {
      cleanupErrors.push(error)
    }
  }

  combineErrors(primary, cleanupErrors)

  if (recorded) await writeFile(join(folder, "chapters.vtt"), writeChapters(cues))

  return {
    id: scenario.id,
    outcome: steps.some((step) => step.outcome === "failed") ? "failed" : "passed",
    steps: steps as [StepProof, ...StepProof[]],
    trace: `${prefix}/trace.zip`,
    ...(recorded ? { video: `${prefix}/video.webm`, chapters: `${prefix}/chapters.vtt` } : {}),
  }
}
