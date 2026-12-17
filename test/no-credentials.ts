/**
 * Every spec runs with no credential, on every machine. Vitest runs this before any spec file
 * loads (`vitest.config.ts`): anything in the environment shaped like a credential, or named for
 * XipSign, goes, and `no-credentials.spec.ts` keeps saying so.
 */

/** Names that are a secret in themselves, in any case. */
const SECRET =
  /(TOKEN|SECRET|PASSWORD|CREDENTIAL|AUTH|APIKEY|API_KEY|_KEY$|_KEYS$|COOKIE|PRIVATE)/i;

/** Names that are XipSign's own, such as XIPSIGN_KEY. */
const XIPSIGN = /^XIPSIGN_/i;

/** True where a spec process has no business carrying the variable. */
export function credentialShaped(name: string): boolean {
  return SECRET.test(name) || XIPSIGN.test(name);
}

/** Removes every such variable from `env`, answering the names it removed. */
export function strip(env: Record<string, string | undefined>): string[] {
  const removed = Object.keys(env).filter(credentialShaped);
  for (const name of removed) delete env[name];
  return removed;
}

strip(process.env);
