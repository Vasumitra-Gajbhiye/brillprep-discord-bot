export type MessageFormat = "layout" | "embed";

export type Config = {
  discordToken: string;
  apiUrl: string;
  serviceKey: string;
  /** Format of new messages. Edits always keep the message's own format. */
  messageFormat: MessageFormat;
  /** Whether a student's own card becomes its result, or the result goes below it. */
  privateResult: "replace" | "below";
  /** Which commands to register on every start. Hosted only leaves out `/physics`. */
  registerCommands: "off" | "all" | "hosted-only";
};

export type Env = Record<string, string | undefined>;

export function required(env: Env, name: string): string {
  const value = env[name]?.trim();
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

function oneOf<T extends string>(env: Env, name: string, allowed: readonly [T, ...T[]]): T {
  const value = env[name]?.trim();
  if (!value) return allowed[0];
  const match = allowed.find((option) => option === value);
  if (!match) throw new Error(`${name} must be one of: ${allowed.join(", ")}`);
  return match;
}

function apiUrl(env: Env): string {
  const url = new URL(required(env, "BRILLPREP_API_URL"));
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
  if (url.protocol !== "https:" && !local) {
    throw new Error("BRILLPREP_API_URL must use https");
  }
  return url.origin;
}

export function loadConfig(env: Env): Config {
  return {
    discordToken: required(env, "DISCORD_TOKEN"),
    apiUrl: apiUrl(env),
    serviceKey: required(env, "DISCORD_SERVICE_KEY"),
    messageFormat: oneOf(env, "MESSAGE_FORMAT", ["layout", "embed"]),
    privateResult: oneOf(env, "PRIVATE_RESULT", ["replace", "below"]),
    registerCommands: oneOf(env, "REGISTER_COMMANDS", ["off", "all", "hosted-only"]),
  };
}
