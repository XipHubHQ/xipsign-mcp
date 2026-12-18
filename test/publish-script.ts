/**
 * What the specs read of `scripts/publish.sh`: its source, and the values its lines of the form
 * `<name>=<value>` set.
 */
import { readFileSync } from 'node:fs';
import { expect } from 'vitest';

/** A file of the repository, by its path from the root. */
export function read(path: string): Buffer {
  return readFileSync(new URL(`../${path}`, import.meta.url));
}

const script = read('scripts/publish.sh').toString('utf8');

/** The value the script's one line `<name>=<value>` sets. */
export function setting(name: string): string {
  const lines = script.split('\n').filter((line) => line.startsWith(`${name}=`));
  expect(lines, name).toHaveLength(1);
  return lines[0]!.slice(name.length + 1);
}
