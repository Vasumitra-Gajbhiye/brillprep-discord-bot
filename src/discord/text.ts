const NBSP = "\u00a0";

const POWER = "[⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹]";
const UNIT =
  "(?:°C|%|min|dm|rad|dB|eV|[pnµμmckMGT]?(?:mol|cd|Hz|Pa|Wb|Bq|Sv|Gy|eV|m|g|s|A|K|N|J|W|C|V|F|Ω|Ω|S|T|H|L|h))";
const END = "(?![\\p{L}\\p{N}_⁻⁺⁰¹²³⁴⁵⁶⁷⁸⁹])";
/** After the first unit, a bare letter is more likely a word than a unit. */
const NEXT_UNIT = `(?:${UNIT}${POWER}+|[msh])${END}`;

const AFTER_NUMBER = new RegExp(
  `(?<=[\\d⁰¹²³⁴⁵⁶⁷⁸⁹]) ${UNIT}${POWER}*${END}(?: ${NEXT_UNIT})*`,
  "gu",
);
const ON_ITS_OWN = new RegExp(
  `(?<![\\p{L}\\p{N}])${UNIT}${POWER}*(?: ${UNIT}${POWER}+${END})+`,
  "gu",
);

/**
 * Keeps "14 m s⁻¹" on one line. Only swaps spaces for no-break spaces, so the
 * words a reviewer approved don't change.
 */
export function bindUnits(text: string): string {
  const bind = (match: string) => match.replaceAll(" ", NBSP);
  return text.replace(AFTER_NUMBER, bind).replace(ON_ITS_OWN, bind);
}

/** Shows text exactly as written, with none of it read as Discord markdown. */
export function escapeMarkdown(text: string): string {
  return text
    .replace(/[\\*_~`|<[\]]/g, "\\$&")
    .split("\n")
    .map((line) =>
      line
        .replace(/^(\s*)([#>+-])/, "$1\\$2")
        .replace(/^(\s*\d+)([.)])(?=\s)/, "$1\\$2"),
    )
    .join("\n");
}

export function unescapeMarkdown(text: string): string {
  return text.replace(/\\([^0-9A-Za-z\s])/g, "$1");
}

/** Text from the service, ready to put in a message. */
export const plain = (text: string) => escapeMarkdown(bindUnits(text));

export const small = (text: string) => `-# ${text}`;

/** R: "2 hours ago". t: "00:00". Each reader sees their own time zone. */
export const timestamp = (iso: string, style: "R" | "t") =>
  `<t:${Math.floor(Date.parse(iso) / 1000)}:${style}>`;
