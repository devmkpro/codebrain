import { describe, expect, it } from "vitest";
import { withoutSessionArgs } from "./structured-spawn";

describe("withoutSessionArgs", () => {
  it("drops the session flags and keeps the rest", () => {
    expect(withoutSessionArgs(["--session-id", "abc", "--model", "x", "--resume=r", "-c", "--add-dir", "C:/a"])).toEqual(["--model", "x", "--add-dir", "C:/a"]);
  });
});
