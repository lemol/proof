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

/**
 * Why typed text would not replace this element's content, if it would not.
 * It runs in the page, so it refers to nothing outside itself.
 */
export const refusal = (element: Element): string | undefined => {
  const tag = element.tagName.toLowerCase()

  if (tag === "input" || tag === "textarea") {
    const field = element as HTMLInputElement | HTMLTextAreaElement

    if (
      tag === "input" &&
      !["text", "search", "url", "tel", "email", "password", "number"].includes(field.type)
    ) {
      return `an <input type="${field.type}"> does not take typed text`
    }

    if (field.disabled) return "the field is disabled"

    if (field.readOnly) return "the field is read-only"

    return undefined
  }

  if ((element as HTMLElement).isContentEditable) return undefined

  return `a <${tag}> is not a text field`
}

const selectContents = (element: Element): void => {
  if ("select" in element && typeof element.select === "function") {
    element.select()

    return
  }

  element.ownerDocument.getSelection()?.selectAllChildren(element)
}

/**
 * Replace a text field's content the way a person does: click it, then type.
 *
 * `locator.fill` sets the whole value in one step, which a recording shows as
 * text appearing from nowhere. This clicks the field, so the recording's
 * cursor travels to it, selects what it holds and types `text` one character
 * at a time, `pace.key` milliseconds apart; empty text clears the field.
 *
 * The locator must be the field itself: a text-like `<input>`, a
 * `<textarea>` or an editable element, enabled and not read-only. Anything
 * else rejects before the click, where typing would silently change nothing.
 *
 * Without video nothing is paced, and the app receives the same pointer,
 * focus, key and input events. Events that depend on timing, `select` and
 * `selectionchange`, can differ in number and order.
 */
export const typeInto = async (locator: Locator, text: string): Promise<void> => {
  const recording = recordings.get(locator.page())
  const reason = await locator.evaluate(refusal)

  if (reason !== undefined) throw new Error(`typeInto: ${reason}`)

  await locator.click()
  await locator.evaluate(selectContents)

  const enter = () =>
    text === ""
      ? locator.press("Delete")
      : locator.pressSequentially(text, { delay: recording?.key ?? 0 })

  await (recording ? recording.unpaced(enter) : enter())
}
