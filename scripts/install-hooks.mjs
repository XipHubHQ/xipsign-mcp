/**
 * Puts the scan before each push in place: git runs `.githooks/pre-push` once `core.hooksPath`
 * names its folder, which `pnpm install` sets through package.json's `prepare`, so a fresh clone
 * has it. Outside a git work tree, as in a folder unpacked from an archive, there is no push to
 * scan, and it sets nothing.
 */
import { execFileSync } from 'node:child_process';

/** Whether git sees a work tree here. */
function inWorkTree() {
  try {
    const answer = execFileSync('git', ['rev-parse', '--is-inside-work-tree'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return answer.trim() === 'true';
  } catch {
    return false;
  }
}

if (inWorkTree()) execFileSync('git', ['config', 'core.hooksPath', '.githooks']);
