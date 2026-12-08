import { expect, test } from "bun:test"
import { caption } from "./caption"

test("a running caption names the step, its position and its expectation", () => {
  const html = caption({
    ordinal: 2,
    total: 4,
    action: "openTask",
    expected: "The selected task is open",
    state: "running",
  })

  expect(html).toContain("●")
  expect(html).toContain("2/4")
  expect(html).toContain("openTask")
  expect(html).toContain("The selected task is open")
})

test("a failed caption shows the error in place of the expectation", () => {
  const html = caption({
    ordinal: 1,
    total: 1,
    action: "post",
    expected: "The review appears",
    state: "failed",
    error: "Review was \u001B[2mabsent\u001B[22m",
  })

  expect(html).toContain("✕")
  expect(html).toContain("Review was absent")
  expect(html).not.toContain("The review appears")
})

test("caption text cannot add markup, and long text is cut", () => {
  const html = caption({
    ordinal: 1,
    total: 1,
    action: '<img src=x onerror="alert(1)">',
    expected: `line\nbreak ${"x".repeat(400)}`,
    state: "passed",
  })

  expect(html).not.toContain("<img")
  expect(html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;")
  expect(html).toContain("line break")
  expect(html).toContain("…")
  expect(html).not.toContain("x".repeat(300))
})

test("a caption without an expectation has a single line", () => {
  const html = caption({ ordinal: 1, total: 2, action: "open", state: "passed" })

  expect(html).toContain("✓")
  expect(html.match(/<div/gu)).toHaveLength(2)
})
