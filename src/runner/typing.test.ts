import { expect, test } from "bun:test"
import type { Locator, Page } from "playwright"
import { setRecording, typeInto } from "./typing"

const field = () => {
  const calls: unknown[][] = []
  const page = {} as Page
  const locator = {
    page: () => page,
    click: async () => {
      calls.push(["click"])
    },
    evaluate: async () => {
      calls.push(["select"])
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
