import chalk from "chalk";
import type { User } from "../../rest/generated";

/** Names a user in a status line as `<email> (id <id>)`. */
export function formatUserSummary(user: User): string {
  // The API returns `email: null` for accounts that have none; fall back to the label.
  return `${chalk.bold(user.email ?? user.label)} (id ${user.id})`;
}
