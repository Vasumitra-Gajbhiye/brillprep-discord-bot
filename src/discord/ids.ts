/** Button and menu IDs: `bp1:<verb>[:<card ref>[:<extra>]]`, up to 100 characters. */
const VERBS = {
  answer: "a",
  tryAgain: "t",
  myResult: "s",
  report: "r",
  reportPick: "rp",
  reportCancel: "rx",
  finish: "f",
  fresh: "n",
  retry: "y",
  guessed: "g",
  check: "c",
  practice: "p",
  me: "m",
  openResult: "mo",
  forget: "fy",
  keep: "fn",
  hostPost: "hp",
  hostSwap: "hs",
  hostCancel: "hx",
  hostClose: "hc",
} as const;
export type Verb = keyof typeof VERBS;

const BY_CODE = new Map(
  Object.entries(VERBS).map(([verb, code]) => [code as string, verb as Verb]),
);

export function makeId(verb: Verb, ref?: string, extra?: string): string {
  return ["bp1", VERBS[verb], ref, extra].filter((part) => part !== undefined).join(":");
}

export type ParsedId = { verb: Verb; ref: string; extra: string };

const NO_REF: ReadonlySet<Verb> = new Set([
  "fresh",
  "finish",
  "check",
  "practice",
  "me",
  "openResult",
  "forget",
  "keep",
  "hostSwap",
  "hostCancel",
]);

/** Null for a button from an older bot, or anything else we didn't write. */
export function parseId(id: string): ParsedId | null {
  const match = /^bp1:([a-z]+)(?::([A-Za-z0-9]{22})(?::([\w-]+))?)?$/.exec(id);
  const verb = match && BY_CODE.get(match[1]!);
  if (!verb || (!match[2] && !NO_REF.has(verb))) return null;
  return { verb, ref: match[2] ?? "", extra: match[3] ?? "" };
}
