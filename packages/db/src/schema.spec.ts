import { describe, expect, it } from "vitest";
import { SEED_ACCOUNTS } from "./seed.js";

describe("seed chart of accounts", () => {
  it("has unique codes and the canonical AR/AP/revenue accounts", () => {
    const codes = SEED_ACCOUNTS.map((a) => a.code);
    expect(new Set(codes).size).toBe(codes.length);
    expect(codes).toContain("1100");
    expect(codes).toContain("2000");
    expect(codes).toContain("4000");
  });
});
