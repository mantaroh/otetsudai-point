import { describe, expect, it } from "vitest";
import { statusOf } from "../../src/worker/db/seasonal";
import { asDate } from "../../src/worker/lib/validate";

describe("statusOf", () => {
  // 年末の大そうじ。年をまたぐ期間でも、文字列のまま比べて正しく判定できること
  const starts = "2026-12-26";
  const ends = "2027-01-03";

  it("はじまりの日の前は upcoming", () => {
    expect(statusOf(starts, ends, "2026-12-25")).toBe("upcoming");
  });

  it("はじまりの日とおわりの日は、当日を含めて active", () => {
    expect(statusOf(starts, ends, "2026-12-26")).toBe("active");
    expect(statusOf(starts, ends, "2026-12-31")).toBe("active");
    expect(statusOf(starts, ends, "2027-01-01")).toBe("active");
    expect(statusOf(starts, ends, "2027-01-03")).toBe("active");
  });

  it("おわりの日の翌日から ended", () => {
    expect(statusOf(starts, ends, "2027-01-04")).toBe("ended");
  });

  it("1日だけのメニュー", () => {
    expect(statusOf("2026-12-31", "2026-12-31", "2026-12-30")).toBe("upcoming");
    expect(statusOf("2026-12-31", "2026-12-31", "2026-12-31")).toBe("active");
    expect(statusOf("2026-12-31", "2026-12-31", "2027-01-01")).toBe("ended");
  });
});

describe("asDate", () => {
  it("YYYY-MM-DD をそのまま返す", () => {
    expect(asDate("2026-12-29", "日付")).toBe("2026-12-29");
    expect(asDate("2028-02-29", "日付")).toBe("2028-02-29");
  });

  it("形が違うものは断る", () => {
    for (const value of ["2026-12-29T00:00:00Z", "2026/12/29", "12-29", "", null, 20261229]) {
      expect(() => asDate(value, "日付")).toThrow();
    }
  });

  it("存在しない日は断る(翌月へ繰り上げない)", () => {
    for (const value of ["2026-02-30", "2027-02-29", "2026-13-01", "2026-00-10", "2026-04-31"]) {
      expect(() => asDate(value, "日付")).toThrow();
    }
  });
});
