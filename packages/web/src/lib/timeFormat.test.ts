import { describe, expect, it } from "vitest";
import {
  formatDateTimeWithZone,
  formatHhMm,
  formatHhMmSsWithZone,
  formatHhMmWithZone,
  formatMonthDay,
  formatShortDateWithZone,
  formatUtcOffsetMinutes,
  getTimeZoneLabel,
  isValidTimeZoneMode,
  resolveTimeZoneOffsetMinutes,
} from "./timeFormat";

describe("timeFormat UTC, local, and preset timezone helpers", () => {
  // 2026-12-17T16:49:00.000Z
  const ts1649 = Math.floor(Date.UTC(2026, 11, 17, 16, 49, 0) / 1000);
  // 2026-12-17T21:00:00.000Z -> in UTC+7 this is 2026-12-18 04:00
  const ts2100 = Math.floor(Date.UTC(2026, 11, 17, 21, 0, 0) / 1000);
  // 2026-12-18T02:11:01.000Z -> in UTC+7 this is 09:11:01 UTC+7
  const ts021101 = Math.floor(Date.UTC(2026, 11, 18, 2, 11, 1) / 1000);

  it("formats UTC offset minutes cleanly", () => {
    expect(formatUtcOffsetMinutes(0)).toBe("UTC+0");
    expect(formatUtcOffsetMinutes(420)).toBe("UTC+7");
    expect(formatUtcOffsetMinutes(-300)).toBe("UTC-5");
    expect(formatUtcOffsetMinutes(330)).toBe("UTC+5:30");
    expect(formatUtcOffsetMinutes(-210)).toBe("UTC-3:30");
  });

  it("validates timezone modes and resolves preset offsets", () => {
    expect(isValidTimeZoneMode("utc")).toBe(true);
    expect(isValidTimeZoneMode("local")).toBe(true);
    expect(isValidTimeZoneMode("Asia/Ho_Chi_Minh")).toBe(true);
    expect(isValidTimeZoneMode("America/New_York")).toBe(true);
    expect(isValidTimeZoneMode("invalid/zone")).toBe(false);
    expect(isValidTimeZoneMode(null)).toBe(false);

    expect(resolveTimeZoneOffsetMinutes("Asia/Ho_Chi_Minh")).toEqual({
      offsetMinutes: 420,
      label: "UTC+7",
    });
    expect(resolveTimeZoneOffsetMinutes("America/New_York")).toEqual({
      offsetMinutes: -300,
      label: "UTC-5",
    });
    expect(resolveTimeZoneOffsetMinutes("Asia/Kolkata")).toEqual({
      offsetMinutes: 330,
      label: "UTC+5:30",
    });
    expect(resolveTimeZoneOffsetMinutes("unknown/tz")).toEqual({
      offsetMinutes: 0,
      label: "UTC",
    });
  });

  it("returns expected zone labels", () => {
    expect(getTimeZoneLabel("utc", ts1649, 420)).toBe("UTC");
    expect(getTimeZoneLabel("local", ts1649, 420)).toBe("UTC+7");
    expect(getTimeZoneLabel("Asia/Tokyo")).toBe("UTC+9");
  });

  it("formats UTC, local, and preset times accurately, including midnight rollover", () => {
    expect(formatHhMm(ts1649, "utc")).toBe("16:49");
    expect(formatHhMm(ts1649, "local", 420)).toBe("23:49");
    expect(formatHhMm(ts1649, "Asia/Ho_Chi_Minh")).toBe("23:49");

    expect(formatHhMmWithZone(ts1649, "utc")).toBe("16:49 UTC");
    expect(formatHhMmWithZone(ts1649, "local", 420)).toBe("23:49 UTC+7");
    expect(formatHhMmWithZone(ts1649, "America/New_York")).toBe("11:49 UTC-5");

    expect(formatMonthDay(ts1649, "utc")).toBe("Dec 17");
    expect(formatMonthDay(ts1649, "local", 420)).toBe("Dec 17");
    expect(formatMonthDay(ts2100, "utc")).toBe("Dec 17");
    expect(formatMonthDay(ts2100, "local", 420)).toBe("Dec 18");
    expect(formatMonthDay(ts2100, "Asia/Ho_Chi_Minh")).toBe("Dec 18");

    expect(formatDateTimeWithZone(ts1649, "utc")).toBe("16:49 UTC (12-17)");
    expect(formatDateTimeWithZone(ts1649, "local", 420)).toBe("23:49 UTC+7 (12-17)");
    expect(formatDateTimeWithZone(ts2100, "local", 420)).toBe("04:00 UTC+7 (12-18)");
    expect(formatDateTimeWithZone(ts2100, "Asia/Ho_Chi_Minh")).toBe("04:00 UTC+7 (12-18)");

    expect(formatShortDateWithZone(ts1649, "utc")).toBe("Dec 17 · 16:49 UTC");
    expect(formatShortDateWithZone(ts2100, "local", 420)).toBe("Dec 18 · 04:00 UTC+7");
  });

  it("formats live HH:MM:SS clock with zone for presets", () => {
    expect(formatHhMmSsWithZone(ts021101, "utc")).toBe("02:11:01 UTC");
    expect(formatHhMmSsWithZone(ts021101, "Asia/Ho_Chi_Minh")).toBe("09:11:01 UTC+7");
    expect(formatHhMmSsWithZone(ts021101, "America/New_York")).toBe("21:11:01 UTC-5");
    expect(formatHhMmSsWithZone(ts021101, "Asia/Kolkata")).toBe("07:41:01 UTC+5:30");
  });

  it("handles zero or invalid timestamps as Pending", () => {
    expect(formatDateTimeWithZone(0, "local", 420)).toBe("Pending");
    expect(formatDateTimeWithZone(Number.NaN, "utc")).toBe("Pending");
  });
});
