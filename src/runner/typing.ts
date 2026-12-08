import type { Locator, Page } from "playwright"

export interface Recording {
  /** Milliseconds between two typed characters. */
  readonly key: number
  /** Run input that follows a paced action at once, without a pause of its own. */
  readonly unpaced: <A>(run: () => Promise<A>) => Promise<A>
}

const recordings = new WeakMap<Page, Recording>()

export const setRecording = (page: Page, recording: Recording): void => {
  recordings.set(page, recording)
}

const selectContents = (element: Element): void => {
  if ("select" in element && typeof element.select === "function") {
    element.select()

    return
  }

  element.ownerDocument.getSelection()?.selectAllChildren(element)
}

/**
 * Replace a field's content the way a person does: click it, then type.
 *
 * `locator.fill` sets the whole value in one step, which a recording shows as
 * text appearing from nowhere. This clicks the field, so the recording's
 * cursor travels to it, selects what it holds and types `text` one character
 * at a time, `pace.key` milliseconds apart; empty text clears the field. The
 * app receives the same events with or without video, where nothing is paced.
 */
export const typeInto = async (locator: Locator, text: string): Promise<void> => {
  const recording = recordings.get(locator.page())

  await locator.click()
  await locator.evaluate(selectContents)

  const enter = () =>
    text === ""
      ? locator.press("Delete")
      : locator.pressSequentially(text, { delay: recording?.key ?? 0 })

  await (recording ? recording.unpaced(enter) : enter())
}
