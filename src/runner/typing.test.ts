import { expect, test } from "bun:test"
import type { Locator, Page } from "playwright"
import { refusal, setRecording, typeInto } from "./typing"

const field = (refused?: string) => {
  const calls: unknown[][] = []
  const page = {} as Page
  let evaluations = 0
  const locator = {
    page: () => page,
    click: async () => {
      calls.push(["click"])
    },
    // The first evaluation asks whether the element takes typed text.
    evaluate: async () => {
      if (evaluations++ === 0) return refused

      calls.push(["select"])

      return undefined
    },
    pressSequentially: async (text: string, options: unknown) => {
      calls.push(["type", text, options])
    },
    press: async (key: string) => {
      calls.push(["press", key])
    },
  } as unknown as Locator

  return { calls, page, locator }
}

const element = (properties: Record<string, unknown>) => properties as unknown as Element

test("typing clicks the field, selects its content and types without a delay off camera", async () => {
  const { calls, locator } = field()

  await typeInto(locator, "Ada")

  expect(calls).toEqual([["click"], ["select"], ["type", "Ada", { delay: 0 }]])
})

test("a recording spaces the keys and types right after the click", async () => {
  const { calls, page, locator } = field()

  setRecording(page, {
    key: 60,
    unpaced: async (run) => {
      calls.push(["unpaced"])

      try {
        return await run()
      } finally {
        calls.push(["paced"])
      }
    },
  })

  await typeInto(locator, "Ada")

  expect(calls).toEqual([
    ["click"],
    ["select"],
    ["unpaced"],
    ["type", "Ada", { delay: 60 }],
    ["paced"],
  ])
})

test("empty text clears the field", async () => {
  const { calls, locator } = field()

  await typeInto(locator, "")

  expect(calls).toEqual([["click"], ["select"], ["press", "Delete"]])
})

test("an element that typing would not change rejects before it is clicked", async () => {
  const { calls, locator } = field("the field is read-only")

  expect(await typeInto(locator, "Ada").catch((cause: unknown) => cause)).toEqual(
    new Error("typeInto: the field is read-only"),
  )
  expect(calls).toEqual([])
})

test("text-like inputs, textareas and editable elements take typed text", () => {
  for (const type of ["text", "search", "url", "tel", "email", "password", "number"]) {
    expect(refusal(element({ tagName: "INPUT", type, disabled: false, readOnly: false }))).toBe(
      undefined,
    )
  }

  expect(refusal(element({ tagName: "TEXTAREA", disabled: false, readOnly: false }))).toBe(
    undefined,
  )
  expect(refusal(element({ tagName: "DIV", isContentEditable: true }))).toBe(undefined)
})

test("other inputs, read-only or disabled fields and plain elements are refused", () => {
  expect(refusal(element({ tagName: "INPUT", type: "date" }))).toContain('type="date"')
  expect(refusal(element({ tagName: "INPUT", type: "checkbox" }))).toContain("checkbox")
  expect(refusal(element({ tagName: "INPUT", type: "text", readOnly: true }))).toContain(
    "read-only",
  )
  expect(refusal(element({ tagName: "TEXTAREA", disabled: true }))).toContain("disabled")
  expect(refusal(element({ tagName: "LABEL", isContentEditable: false }))).toContain("<label>")
  expect(refusal(element({ tagName: "DIV", isContentEditable: false }))).toContain("<div>")
})
