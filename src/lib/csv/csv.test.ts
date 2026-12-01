import { describe, expect, test } from "vitest";
import { sanitizeCsvCell, toCsv } from ".";

describe("sanitizeCsvCell", () => {
  test.each(["=SUM(A1:A2)", "+1+1", "-2+3", "@cmd", "\tx", "\rx"])(
    "escapes formula-leading text %j",
    (value) => {
      expect(sanitizeCsvCell(value)).toBe(`'${value}`);
    },
  );

  test("leaves regular text untouched", () => {
    expect(sanitizeCsvCell("Acme Holdings")).toBe("Acme Holdings");
    expect(sanitizeCsvCell("")).toBe("");
  });

  test("leaves numbers (including negatives) untouched", () => {
    expect(sanitizeCsvCell(-5)).toBe(-5);
    expect(sanitizeCsvCell(1000)).toBe(1000);
  });

  test("leaves null/undefined untouched", () => {
    expect(sanitizeCsvCell(null)).toBeNull();
    expect(sanitizeCsvCell(undefined)).toBeUndefined();
  });
});

describe("toCsv", () => {
  test("sanitises headers and cells", () => {
    const csv = toCsv(
      ["Name", "=Class"],
      [
        ["=HYPERLINK(\"http://x\")", 10],
        ["Jane", -3],
      ],
    );

    expect(csv.split("\r\n")).toEqual([
      "Name,'=Class",
      "\"'=HYPERLINK(\"\"http://x\"\")\",10",
      "Jane,-3",
    ]);
  });
});
