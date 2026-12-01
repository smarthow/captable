import { describe, expect, it } from "vitest";
import { safeCallbackUrl } from "./safe-callback-url";

describe("safeCallbackUrl", () => {
  it("keeps same-origin paths", () => {
    expect(safeCallbackUrl("/oauth/authorize?client_id=x")).toBe(
      "/oauth/authorize?client_id=x",
    );
  });
  it.each([
    "https://evil.example",
    "//evil.example",
    "/\\evil.example",
    "javascript:alert(1)",
    "/a\nb",
    undefined,
    "",
  ])("falls back for %s", (v) =>
    expect(safeCallbackUrl(v)).toBe("/onboarding"),
  );
  it("takes the first array value", () => {
    expect(safeCallbackUrl(["/a", "/b"])).toBe("/a");
  });
});
