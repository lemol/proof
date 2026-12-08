import { expect, test } from "bun:test"
import { cosmetic, undecorate } from "./decorations"

const never = () => new Promise<void>(() => {})

test("a cosmetic call that stalls or rejects is left behind at its deadline", async () => {
  const started = performance.now()

  await cosmetic(never, started + 50)
  await cosmetic(async () => {
    throw new Error("page closed")
  }, started + 5000)

  expect(performance.now() - started).toBeLessThan(1000)
})

test("a clean page needs nothing more than its clearing calls, in order", async () => {
  const calls: string[] = []

  await undecorate({
    clear: [
      async () => {
        calls.push("actions")
      },
      async () => {
        calls.push("caption")
      },
    ],
    again: async () => {
      calls.push("again")
    },
    present: async () => false,
    closed: () => false,
    timeout: 1000,
  })

  expect(calls).toEqual(["actions", "caption"])
})

test("a page still decorated is cleared again until it is clean", async () => {
  let remaining = 2
  let again = 0

  await undecorate({
    clear: [],
    again: async () => {
      again++
      remaining--
    },
    present: async () => remaining > 0,
    closed: () => false,
    timeout: 5000,
  })

  expect(again).toBe(2)
})

test("a page that stays decorated, or cannot be asked, rejects at the timeout", async () => {
  for (const present of [
    async () => true,
    async () => {
      throw new Error("no context")
    },
  ]) {
    const started = performance.now()

    await expect(
      undecorate({
        clear: [never],
        again: never,
        present,
        closed: () => false,
        timeout: 200,
      }),
    ).rejects.toThrow("could not be cleared")

    expect(performance.now() - started).toBeLessThan(2000)
  }
})

test("a closed page is left to the screenshot to report", async () => {
  let asked = false

  await undecorate({
    clear: [],
    again: never,
    present: async () => {
      asked = true

      return true
    },
    closed: () => true,
    timeout: 1000,
  })

  expect(asked).toBe(false)
})
