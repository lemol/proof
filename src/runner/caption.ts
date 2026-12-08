export interface Caption {
  readonly ordinal: number
  readonly total: number
  readonly action: string
  readonly expected?: string
  readonly state: "running" | "passed" | "failed"
  readonly error?: string
}

// One line of plain text, cut to a readable length. Playwright colors its
// error messages for a terminal.
const line = (text: string): string => {
  const plain = text
    .replace(/\p{Cc}\[[0-9;]*m/gu, "")
    .replace(/\s+/gu, " ")
    .trim()

  return plain.length > 240 ? `${plain.slice(0, 239)}…` : plain
}

const escape = (text: string): string =>
  line(text)
    .replace(/&/gu, "&amp;")
    .replace(/</gu, "&lt;")
    .replace(/>/gu, "&gt;")
    .replace(/"/gu, "&quot;")

const marks = { running: "●", passed: "✓", failed: "✕" } as const
const colors = { running: "#8ab4ff", passed: "#5fd38d", failed: "#ff7b72" } as const

// A corner of the recording, never the middle: the page stays visible and
// usable under it while the step runs.
const frame =
  "position:absolute;left:16px;bottom:16px;max-width:min(520px,calc(100% - 32px));" +
  "box-sizing:border-box;padding:10px 14px;border-radius:10px;background:rgba(17,17,17,.86);" +
  "box-shadow:0 4px 16px rgba(0,0,0,.3);color:#fff;font:14px/1.4 system-ui,-apple-system,sans-serif"

/** The HTML of a step's caption, drawn over the recording and never the app. */
export const caption = (step: Caption): string => {
  const detail = step.state === "failed" ? (step.error ?? step.expected) : step.expected
  const second =
    detail === undefined
      ? ""
      : `<div style="margin-top:2px;font-size:13px;color:${step.state === "failed" ? colors.failed : "rgba(255,255,255,.72)"}">${escape(detail)}</div>`

  return (
    `<div style="${frame}"><div style="font-weight:600">` +
    `<span style="color:${colors[step.state]}">${marks[step.state]}</span> ` +
    `<span style="font-weight:400;color:rgba(255,255,255,.6)">${step.ordinal}/${step.total}</span> ` +
    `${escape(step.action)}</div>${second}</div>`
  )
}
