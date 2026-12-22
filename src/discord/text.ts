/**
 * Shows the service's text exactly as written, with none of it read as Discord
 * markdown. The service has already kept each value on one line with its unit.
 */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\*_~`|<[\]]/g, "\\$&")
    .split("\n")
    .map((line) =>
      line.replace(/^(\s*)([#>+-])/, "$1\\$2").replace(/^(\s*\d+)([.)])(?=\s)/, "$1\\$2"),
    )
    .join("\n");
}

export function unescapeMarkdown(text: string): string {
  return text.replace(/\\([^0-9A-Za-z\s])/g, "$1");
}

export const small = (text: string) => `-# ${text}`;

/** R: "2 hours ago". t: "00:00". D: "10 January 2030". Each reader sees their own time zone. */
export const timestamp = (iso: string, style: "R" | "t" | "D") =>
  `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;

const UNITS = [
  ["day", 86_400_000],
  ["hour", 3_600_000],
  ["minute", 60_000],
] as const;
const relative = new Intl.RelativeTimeFormat("en-GB");

/** The same as `R`, for a menu, where Discord doesn't draw timestamps. */
export function ago(iso: string, now = Date.now()): string {
  const passed = Math.max(now - Date.parse(iso), 0);
  const [unit, length] = UNITS.find(([, size]) => passed >= size) ?? UNITS[2];
  return relative.format(-Math.max(Math.floor(passed / length), 1), unit);
}
