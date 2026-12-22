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

/** R: "2 hours ago". t: "00:00". Each reader sees their own time zone. */
export const timestamp = (iso: string, style: "R" | "t") =>
  `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;
