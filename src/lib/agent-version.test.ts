import { expect, test } from "vitest";
import { canSelfUpdate } from "./agent-version";

test.each([
  ["agent-v0.1.2", false],
  ["agent-v0.1.3", true],
  ["agent-v0.1.10", true],
  ["agent-v0.2.0", true],
  ["agent-v1.0.0", true],
  ["dev", false],
  [null, false],
])("canSelfUpdate(%s) is %s", (version, expected) => {
  expect(canSelfUpdate(version)).toBe(expected);
});
