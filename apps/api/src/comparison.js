// Comparison never waives a failed check. Only compare complete, identical ESLint diagnostics.
export function compareStep(original, edited) {
  if (!original || !edited) return "No comparison";
  if (edited.state === "skipped")
    return original.state === "skipped" ? "Skipped in both" : "Missing check";
  if (edited.state === "passed")
    return original.state === "failed"
      ? "Now passing"
      : original.state === "passed"
        ? "Passed in both"
        : "Now checked";
  if (original.state === "passed") return "New failure";
  if (original.state !== "failed") return "No baseline result";
  if (
    edited.name === "lint" &&
    original.detail === edited.detail &&
    edited.detail.length < 1600 &&
    !edited.detail.includes("[hidden]") &&
    /^\/work\/app\//m.test(edited.detail) &&
    /\d+:\d+\s+error\b/.test(edited.detail)
  )
    return "Same lint output";
  return "Both failed · review logs";
}
