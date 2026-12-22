type Fields = Record<string, string | number | boolean | undefined>;

export type Log = {
  info(event: string, fields?: Fields): void;
  warn(event: string, fields?: Fields): void;
  error(event: string, fields?: Fields): void;
};

const line = (event: string, fields: Fields = {}) =>
  JSON.stringify({ at: new Date().toISOString(), event, ...fields });

/** Never pass Discord IDs, tokens, card refs or a student's answer to this. */
export const consoleLog: Log = {
  info: (event, fields) => console.log(line(event, fields)),
  warn: (event, fields) => console.warn(line(event, fields)),
  error: (event, fields) => console.error(line(event, fields)),
};

/**
 * The parts of an error that are safe to log. discord.js errors also carry the
 * request URL and body, which hold the interaction token and message text.
 */
export function describeError(error: unknown): Fields {
  if (!(error instanceof Error)) return { error: "unknown" };
  const where = /\n\s+at .*?([^/\\(]+:\d+):\d+\)?(?:\n|$)/.exec(error.stack ?? "")?.[1];
  const { code, status } = error as { code?: unknown; status?: unknown };
  return {
    error: error.name.replace(/\[.*\]/, ""),
    code: typeof code === "string" || typeof code === "number" ? code : undefined,
    status: typeof status === "number" ? status : undefined,
    where,
  };
}
