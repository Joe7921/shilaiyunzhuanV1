/** Server configuration is resolved at request time, never from chat input. */
export function serverEnvironment(): Record<string, string | undefined> {
  return process.env;
}
