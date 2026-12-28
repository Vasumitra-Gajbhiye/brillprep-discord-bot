import { MessageFlags, type ChatInputCommandInteraction } from "discord.js";
import type { Problem } from "../api/contract";
import { QUESTIONS } from "../commands";
import { notice } from "./cards";
import { COPY, problemText } from "./copy";
import { deliver, hostOf, type Deps } from "./respond";

/** What went wrong for an admin, and whether anything changed. */
function limitProblem(problem: Problem): string {
  switch (problem.reason) {
    case "FAILED":
      return problem.missing ? COPY.limitNotSupported : COPY.limitFailed;
    case "PAUSED":
      return COPY.limitPaused;
    case "SCOPE_NOT_ALLOWED":
      return COPY.limitNotSetUp;
    case "MANAGER_ONLY":
    case "TOO_FAST":
      return problemText(problem);
    default:
      return COPY.limitUnavailable;
  }
}

/** `/daily-limit`. The service keeps the number and checks who is asking. */
export async function setDailyLimit(
  deps: Deps,
  i: ChatInputCommandInteraction<"cached" | "raw">,
): Promise<void> {
  await i.deferReply({ flags: MessageFlags.Ephemeral });
  const outcome = await deps.api.setDailyLimit(hostOf(i), i.options.getInteger(QUESTIONS, true));
  const words = outcome.ok
    ? COPY.limitSet(outcome.data.dailyLimit, outcome.data.previousDailyLimit)
    : limitProblem(outcome.problem);
  await deliver(deps, i, { format: deps.config.messageFormat, before: null }, notice(words));
}
