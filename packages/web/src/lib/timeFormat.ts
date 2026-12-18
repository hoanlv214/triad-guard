export type TimeZoneMode = "utc" | "local" | (string & {});

export interface TimeZoneOption {
  id: string;
  label: string;
  city: string;
  offsetMinutes: number;
  keywords?: string;
}

export const TIMEZONE_OPTIONS: readonly TimeZoneOption[] = [
  { id: "Pacific/Honolulu", label: "(UTC-10) Honolulu", city: "Honolulu", offsetMinutes: -600, keywords: "hawaii" },
  { id: "America/Anchorage", label: "(UTC-9) Anchorage", city: "Anchorage", offsetMinutes: -540, keywords: "alaska" },
  { id: "America/Juneau", label: "(UTC-9) Juneau", city: "Juneau", offsetMinutes: -540, keywords: "alaska" },
  { id: "America/Los_Angeles", label: "(UTC-8) Los Angeles", city: "Los Angeles", offsetMinutes: -480, keywords: "pst california san francisco seattle" },
  { id: "America/Vancouver", label: "(UTC-8) Vancouver", city: "Vancouver", offsetMinutes: -480, keywords: "canada" },
  { id: "America/Denver", label: "(UTC-7) Denver", city: "Denver", offsetMinutes: -420, keywords: "mst" },
  { id: "America/Phoenix", label: "(UTC-7) Phoenix", city: "Phoenix", offsetMinutes: -420, keywords: "arizona" },
  { id: "America/Chicago", label: "(UTC-6) Chicago", city: "Chicago", offsetMinutes: -360, keywords: "cst" },
  { id: "America/San_Salvador", label: "(UTC-6) San Salvador", city: "San Salvador", offsetMinutes: -360 },
  { id: "America/Mexico_City", label: "(UTC-6) Mexico City", city: "Mexico City", offsetMinutes: -360, keywords: "mexico" },
  { id: "America/New_York", label: "(UTC-5) New York", city: "New York", offsetMinutes: -300, keywords: "est wall street usa" },
  { id: "America/Bogota", label: "(UTC-5) Bogota", city: "Bogota", offsetMinutes: -300, keywords: "colombia" },
  { id: "America/Toronto", label: "(UTC-5) Toronto", city: "Toronto", offsetMinutes: -300, keywords: "canada" },
  { id: "America/Santiago", label: "(UTC-4) Santiago", city: "Santiago", offsetMinutes: -240, keywords: "chile" },
  { id: "America/Sao_Paulo", label: "(UTC-3) Sao Paulo", city: "Sao Paulo", offsetMinutes: -180, keywords: "brazil" },
  { id: "America/Buenos_Aires", label: "(UTC-3) Buenos Aires", city: "Buenos Aires", offsetMinutes: -180, keywords: "argentina" },
  { id: "Europe/London", label: "(UTC+0) London", city: "London", offsetMinutes: 0, keywords: "uk gmt" },
  { id: "Europe/Paris", label: "(UTC+1) Paris", city: "Paris", offsetMinutes: 60, keywords: "france cet" },
  { id: "Europe/Berlin", label: "(UTC+1) Berlin", city: "Berlin", offsetMinutes: 60, keywords: "germany frankfurt cet" },
  { id: "Europe/Athens", label: "(UTC+2) Athens", city: "Athens", offsetMinutes: 120, keywords: "greece eet" },
  { id: "Africa/Cairo", label: "(UTC+2) Cairo", city: "Cairo", offsetMinutes: 120, keywords: "egypt" },
  { id: "Europe/Moscow", label: "(UTC+3) Moscow", city: "Moscow", offsetMinutes: 180, keywords: "russia" },
  { id: "Asia/Riyadh", label: "(UTC+3) Riyadh", city: "Riyadh", offsetMinutes: 180, keywords: "saudi" },
  { id: "Asia/Dubai", label: "(UTC+4) Dubai", city: "Dubai", offsetMinutes: 240, keywords: "uae" },
  { id: "Asia/Karachi", label: "(UTC+5) Karachi", city: "Karachi", offsetMinutes: 300, keywords: "pakistan" },
  { id: "Asia/Kolkata", label: "(UTC+5:30) Kolkata", city: "Kolkata", offsetMinutes: 330, keywords: "india mumbai delhi ist" },
  { id: "Asia/Dhaka", label: "(UTC+6) Dhaka", city: "Dhaka", offsetMinutes: 360, keywords: "bangladesh" },
  { id: "Asia/Ho_Chi_Minh", label: "(UTC+7) Ho Chi Minh", city: "Ho Chi Minh", offsetMinutes: 420, keywords: "vietnam saigon hanoi vn" },
  { id: "Asia/Bangkok", label: "(UTC+7) Bangkok", city: "Bangkok", offsetMinutes: 420, keywords: "thailand" },
  { id: "Asia/Jakarta", label: "(UTC+7) Jakarta", city: "Jakarta", offsetMinutes: 420, keywords: "indonesia" },
  { id: "Asia/Singapore", label: "(UTC+8) Singapore", city: "Singapore", offsetMinutes: 480, keywords: "sg" },
  { id: "Asia/Hong_Kong", label: "(UTC+8) Hong Kong", city: "Hong Kong", offsetMinutes: 480, keywords: "hk" },
  { id: "Asia/Shanghai", label: "(UTC+8) Shanghai", city: "Shanghai", offsetMinutes: 480, keywords: "china beijing" },
  { id: "Asia/Tokyo", label: "(UTC+9) Tokyo", city: "Tokyo", offsetMinutes: 540, keywords: "japan jst" },
  { id: "Asia/Seoul", label: "(UTC+9) Seoul", city: "Seoul", offsetMinutes: 540, keywords: "korea kst" },
  { id: "Australia/Adelaide", label: "(UTC+9:30) Adelaide", city: "Adelaide", offsetMinutes: 570, keywords: "australia" },
  { id: "Australia/Sydney", label: "(UTC+10) Sydney", city: "Sydney", offsetMinutes: 600, keywords: "australia" },
  { id: "Pacific/Auckland", label: "(UTC+12) Auckland", city: "Auckland", offsetMinutes: 720, keywords: "new zealand" },
  { id: "Pacific/Apia", label: "(UTC+13) Apia", city: "Apia", offsetMinutes: 780, keywords: "samoa" },
] as const;

const TIMEZONE_BY_ID = new Map<string, TimeZoneOption>(
  TIMEZONE_OPTIONS.map((opt) => [opt.id, opt]),
);

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

export function formatUtcOffsetMinutes(offsetMinutes: number): string {
  if (!Number.isFinite(offsetMinutes) || offsetMinutes === 0) {
    return "UTC+0";
  }
  const sign = offsetMinutes > 0 ? "+" : "-";
  const abs = Math.abs(Math.round(offsetMinutes));
  const hours = Math.floor(abs / 60);
  const mins = abs % 60;
  if (mins === 0) {
    return `UTC${sign}${hours}`;
  }
  return `UTC${sign}${hours}:${String(mins).padStart(2, "0")}`;
}

export function getLocalUtcOffsetMinutes(tsSec?: number): number {
  const date = tsSec !== undefined && Number.isFinite(tsSec) ? new Date(tsSec * 1000) : new Date();
  return -date.getTimezoneOffset();
}

export function getLocalUtcOffsetLabel(tsSec?: number): string {
  return formatUtcOffsetMinutes(getLocalUtcOffsetMinutes(tsSec));
}

export function isValidTimeZoneMode(val: string | null | undefined): val is TimeZoneMode {
  if (!val) return false;
  return val === "utc" || val === "local" || TIMEZONE_BY_ID.has(val);
}

export function getTimeZoneOption(mode: TimeZoneMode): TimeZoneOption | undefined {
  return TIMEZONE_BY_ID.get(mode);
}

export function resolveTimeZoneOffsetMinutes(
  mode: TimeZoneMode,
  tsSec?: number,
  explicitOffsetMinutes?: number,
): { offsetMinutes: number; label: string } {
  if (explicitOffsetMinutes !== undefined) {
    return {
      offsetMinutes: explicitOffsetMinutes,
      label: mode === "utc" ? "UTC" : formatUtcOffsetMinutes(explicitOffsetMinutes),
    };
  }
  if (mode === "utc") {
    return { offsetMinutes: 0, label: "UTC" };
  }
  if (mode === "local") {
    const off = getLocalUtcOffsetMinutes(tsSec);
    return { offsetMinutes: off, label: formatUtcOffsetMinutes(off) };
  }
  const opt = TIMEZONE_BY_ID.get(mode);
  if (opt) {
    return {
      offsetMinutes: opt.offsetMinutes,
      label: formatUtcOffsetMinutes(opt.offsetMinutes),
    };
  }
  return { offsetMinutes: 0, label: "UTC" };
}

export function getTimeZoneLabel(
  mode: TimeZoneMode,
  tsSec?: number,
  offsetMinutes?: number,
): string {
  return resolveTimeZoneOffsetMinutes(mode, tsSec, offsetMinutes).label;
}

function shiftedUtcDate(
  tsSec: number,
  mode: TimeZoneMode,
  offsetMinutes?: number,
): { d: Date; zone: string; offsetSec: number } {
  const resolved = resolveTimeZoneOffsetMinutes(mode, tsSec, offsetMinutes);
  const offsetSec = resolved.offsetMinutes * 60;
  return {
    d: new Date((tsSec + offsetSec) * 1000),
    zone: resolved.label,
    offsetSec,
  };
}

export function formatHhMm(
  tsSec: number,
  mode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): string {
  const { d } = shiftedUtcDate(tsSec, mode, offsetMinutes);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatHhMmWithZone(
  tsSec: number,
  mode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): string {
  const { d, zone } = shiftedUtcDate(tsSec, mode, offsetMinutes);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${hh}:${mm} ${zone}`;
}

export function formatHhMmSsWithZone(
  tsSec: number,
  mode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): string {
  const { d, zone } = shiftedUtcDate(tsSec, mode, offsetMinutes);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const ss = String(d.getUTCSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss} ${zone}`;
}

export function formatMonthDay(
  tsSec: number,
  mode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): string {
  const { d } = shiftedUtcDate(tsSec, mode, offsetMinutes);
  const mon = MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  return `${mon} ${day}`;
}

export function formatDateTimeWithZone(
  tsSec: number,
  mode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): string {
  if (!tsSec || !Number.isFinite(tsSec)) return "Pending";
  const { d, zone } = shiftedUtcDate(tsSec, mode, offsetMinutes);
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  const month = String(d.getUTCMonth() + 1).padStart(2, "0");
  const day = String(d.getUTCDate()).padStart(2, "0");
  return `${hh}:${mm} ${zone} (${month}-${day})`;
}

export function formatShortDateWithZone(
  tsSec: number,
  mode: TimeZoneMode = "utc",
  offsetMinutes?: number,
): string {
  const { d, zone } = shiftedUtcDate(tsSec, mode, offsetMinutes);
  const mon = MONTHS[d.getUTCMonth()];
  const day = d.getUTCDate();
  const hh = String(d.getUTCHours()).padStart(2, "0");
  const mm = String(d.getUTCMinutes()).padStart(2, "0");
  return `${mon} ${day} · ${hh}:${mm} ${zone}`;
}
