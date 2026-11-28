import { fmtNumber, locale, t } from "./i18n";

export function timecode(frame: number, fps: number): string {
  const f = Math.max(0, Math.round(frame));
  const fpsInt = Math.round(fps);
  const totalSeconds = Math.floor(f / fpsInt);
  const ff = f % fpsInt;
  const ss = totalSeconds % 60;
  const mm = Math.floor(totalSeconds / 60) % 60;
  const hh = Math.floor(totalSeconds / 3600);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(hh)}:${p(mm)}:${p(ss)}:${p(ff)}`;
}

export function seconds(s: number | null | undefined, digits = 1): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "–";
  return t("unit.seconds", { v: fmtNumber(s, digits, digits) });
}

export function clock(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return "–";
  const m = Math.floor(s / 60);
  const r = Math.floor(s % 60);
  return `${m}:${String(r).padStart(2, "0")}`;
}

export function bytes(n: number): string {
  if (n < 1024) return t("unit.b", { v: String(n) });
  if (n < 1024 * 1024) return t("unit.kb", { v: (n / 1024).toFixed(0) });
  return t("unit.mb", { v: fmtNumber(n / 1024 / 1024, 1) });
}

export function date(iso: string | null | undefined): string {
  if (!iso) return "–";
  return new Date(iso).toLocaleString(locale(), { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function ratio(w: number, h: number): string {
  const g = (a: number, b: number): number => (b ? g(b, a % b) : a);
  const d = g(w, h);
  return `${w / d}:${h / d}`;
}
