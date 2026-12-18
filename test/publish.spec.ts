/**
 * `scripts/publish.sh` run as a whole, against stand-ins for everything it reaches: a curl that
 * answers as the server, the site, the registry and the repository do, an openssl that reports a
 * key's public half, a publisher that records what it is asked, and a key's file that holds nothing.
 * Nothing leaves the machine, no key is read, and nothing is published.
 */
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { read, setting } from './publish-script.js';

/** What the specs read of the listing. */
interface Listing {
  readonly name: string;
  readonly version: string;
  readonly websiteUrl: string;
  readonly icons: readonly { readonly src: string }[];
  readonly repository: { readonly url: string };
  readonly remotes: readonly { readonly url: string }[];
}

const listing = JSON.parse(read('server.json').toString('utf8')) as Listing;
const scriptPath = fileURLToPath(new URL('../scripts/publish.sh', import.meta.url));

/** The proof the script pins, without the quotes that hold it on its line. */
const proof = setting('proof').replace(/^'|'$/g, '');
const proofShape = /^v=MCPv1; k=ed25519; p=([A-Za-z0-9+/]{43}=)$/;
/** The base64 of the public half the pinned proof names. */
const pinnedHalf = proofShape.exec(proof)?.[1] ?? '';
/** The base64 of a public half the pinned proof does not name. */
const otherHalf = Buffer.alloc(32, 1).toString('base64');

/** The domain a name in the registry is under: its namespace's labels, the other way round. */
const domain = listing.name.split('/')[0]!.split('.').reverse().join('.');
const remote = listing.remotes[0]!.url;
const remoteUrl = new URL(remote);
const metadata = `${remoteUrl.origin}/.well-known/oauth-protected-resource${remoteUrl.pathname}`;
const domainAddress = `https://${domain}/.well-known/mcp-registry-auth`;
const versionAddress = `${setting('registry')}/v0.1/servers/${encodeURIComponent(listing.name)}/versions/${encodeURIComponent(listing.version)}`;
const release = setting('release').replace('$publisher_version', setting('publisher_version'));
const archiveAddress = `${release}/${setting('archive')}`;

/** Every address the script reads before it fetches the publisher, and that fetch. */
const reads = [
  remote,
  metadata,
  listing.websiteUrl,
  ...listing.icons.map((icon) => icon.src),
  listing.repository.url,
  domainAddress,
  versionAddress,
  archiveAddress,
];

/** The path of a program on this machine's PATH. */
function which(name: string): string {
  for (const folder of (process.env['PATH'] ?? '').split(delimiter)) {
    const path = join(folder, name);
    if (existsSync(path)) return path;
  }
  throw new Error(`${name} isn't on the PATH.`);
}

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

/** What a run is given: the key's public half as the stand-in openssl reports it, and the rest. */
interface Options {
  readonly half?: string;
  readonly domainLine?: string;
  readonly mode?: number;
}

/** A folder holding the stand-ins and a key's file, and a way to run the script against them. */
function stage(options: Options = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'publish-spec-'));
  folders.push(dir);
  const bin = join(dir, 'bin');
  mkdirSync(bin);
  mkdirSync(join(dir, 'publisher'));

  const install = (path: string, text: string): void => {
    writeFileSync(path, text);
    chmodSync(path, 0o755);
  };

  // The curl the script calls. Each address gets the answer its real counterpart gives, and every
  // address asked for is written to curl.log. The registry has the version once the publisher
  // has published it.
  install(
    join(bin, 'curl'),
    String.raw`#!/bin/bash
out=
fmt=
fail=no
while [ $# -gt 1 ]; do
  case $1 in
    -o) out=$2; shift ;;
    -w) fmt=$2; shift ;;
    -m | -A | -H | -X | --data) shift ;;
    -f) fail=yes ;;
  esac
  shift
done
url=$1
echo "$url" >> '${dir}/curl.log'
code=599
body=
copy=
case "$url" in
  '${remote}') code=401 ;;
  '${metadata}') code=200 ;;
  '${listing.websiteUrl}') code=200 ;;
  ${listing.icons.map((icon) => `'${icon.src}') code=200 ;;`).join('\n  ')}
  '${listing.repository.url}') code=200 ;;
  '${domainAddress}') code=200; body='${options.domainLine ?? proof}' ;;
  '${versionAddress}')
    if [ -e '${dir}/published' ]; then code=200; body=$(cat '${dir}/readback.json'); else code=404; fi ;;
  '${archiveAddress}') code=200; copy='${dir}/archive.tar.gz' ;;
esac
if [ "$fail" = yes ] && [ "$code" -ge 400 ]; then exit 22; fi
if [ -n "$copy" ]; then cp "$copy" "$out"; fi
case "$fmt" in
  '%{http_code}') printf '%s' "$code" ;;
  ' %{http_code}') printf '%s %s' "$body" "$code" ;;
  *) printf '%s' "$body" ;;
esac
`,
  );

  // The archive's hash is the one the script pins, so the stand-in publisher is taken for the
  // release. Every other file is hashed as it is.
  install(
    join(bin, 'sha256sum'),
    String.raw`#!/bin/bash
case "$1" in
  *.tar.gz) printf '%s  %s\n' '${setting('archive_sha256')}' "$1" ;;
  *) exec '${which('sha256sum')}' "$@" ;;
esac
`,
  );

  // The key's public half is the one given, and its private half is the same bytes. The calls are
  // written to openssl.log, which is how a spec sees whether the key was opened.
  writeFileSync(join(dir, 'half.b64'), options.half ?? pinnedHalf);
  install(
    join(bin, 'openssl'),
    String.raw`#!/bin/bash
echo "$*" >> '${dir}/openssl.log'
case "$*" in
  *-text_pub*) printf 'ED25519 Public-Key:\n' ;;
  *-pubout*) head -c 12 /dev/zero; base64 -d < '${dir}/half.b64' ;;
  *) head -c 16 /dev/zero; base64 -d < '${dir}/half.b64' ;;
esac
`,
  );
  install(
    join(bin, 'xxd'),
    String.raw`#!/bin/bash
od -An -v -tx1 | tr -d ' \n'
echo
`,
  );

  // The publisher the archive holds records what it is asked, and publishing makes the registry
  // answer for the version.
  install(
    join(dir, 'publisher', 'mcp-publisher'),
    String.raw`#!/bin/bash
echo "$*" >> '${dir}/publisher.log'
if [ "$1" = publish ]; then touch '${dir}/published'; fi
`,
  );
  const packed = spawnSync(
    'tar',
    ['-czf', join(dir, 'archive.tar.gz'), '-C', join(dir, 'publisher'), 'mcp-publisher'],
    { encoding: 'utf8' },
  );
  expect(packed.status, packed.stderr).toBe(0);

  writeFileSync(
    join(dir, 'readback.json'),
    JSON.stringify({
      server: { name: listing.name, version: listing.version },
      _meta: { 'io.modelcontextprotocol.registry/official': { status: 'active', isLatest: true } },
    }),
  );

  const key = join(dir, 'key.pem');
  writeFileSync(key, 'stand-in');
  chmodSync(key, options.mode ?? 0o600);

  return {
    key,
    /** The lines a stand-in wrote, none if it was never called. */
    log: (name: string): string[] =>
      existsSync(join(dir, name))
        ? readFileSync(join(dir, name), 'utf8')
            .split('\n')
            .filter((line) => line !== '')
        : [],
    /** The script run with these arguments and nothing of this process's environment but PATH. */
    run: (...args: string[]) => {
      const done = spawnSync('bash', [scriptPath, ...args], {
        encoding: 'utf8',
        env: { PATH: `${bin}${delimiter}${process.env['PATH'] ?? ''}`, HOME: dir },
        timeout: 60_000,
      });
      return { status: done.status, stdout: done.stdout, stderr: done.stderr };
    },
  };
}

describe('the proof the script pins', () => {
  it('is the line the registry reads, naming an ed25519 public key of 32 bytes', () => {
    expect(proofShape.test(proof)).toBe(true);
    expect(Buffer.from(pinnedHalf, 'base64')).toHaveLength(32);
  });
});

describe.skipIf(process.platform !== 'linux' || process.arch !== 'x64')(
  'the publish script run against stand-ins',
  () => {
    describe('with --check', () => {
      it('makes every read the publish makes, runs the publisher only to validate, and opens no key', () => {
        const scene = stage();

        const done = scene.run('--check', scene.key);

        expect(done.status, done.stderr).toBe(0);
        expect(scene.log('curl.log').sort()).toEqual([...reads].sort());
        expect(scene.log('publisher.log')).toEqual(['validate server.json']);
        expect(scene.log('openssl.log')).toEqual([]);
      });

      it.each([
        ['644', 0o644],
        ['660', 0o660],
        ['666', 0o666],
      ])('refuses a key file whose mode is %s, by its mode alone', (_label, mode) => {
        const scene = stage({ mode });

        const done = scene.run('--check', scene.key);

        expect(done.status).toBe(1);
        expect(done.stderr).toMatch(/^Refused: /);
        expect(scene.log('openssl.log')).toEqual([]);
        expect(scene.log('publisher.log')).toEqual([]);
      });

      it('refuses a domain that shows another line than the pinned proof', () => {
        const scene = stage({ domainLine: `v=MCPv1; k=ed25519; p=${otherHalf}` });

        const done = scene.run('--check', scene.key);

        expect(done.status).toBe(1);
        expect(done.stderr).toMatch(/^Refused: /);
        expect(scene.log('curl.log')).not.toContain(versionAddress);
        expect(scene.log('publisher.log')).toEqual([]);
        expect(scene.log('openssl.log')).toEqual([]);
      });

      it('asks for the key file, as the publish does', () => {
        const scene = stage();

        for (const args of [[], ['--check']]) {
          const done = scene.run(...args);

          expect(done.status).toBe(1);
          expect(done.stderr).toMatch(/^Refused: .*--check/);
        }
        expect(scene.log('curl.log')).toEqual([]);
      });
    });

    describe('without --check', () => {
      it('makes the same reads, then signs in, publishes, reads the listing back and signs out', () => {
        const scene = stage();

        const done = scene.run(scene.key);

        expect(done.status, done.stderr).toBe(0);
        expect(scene.log('curl.log').sort()).toEqual([...reads, versionAddress].sort());
        expect(scene.log('openssl.log').length).toBeGreaterThan(0);
        expect(scene.log('publisher.log')).toEqual([
          'validate server.json',
          `login http --domain ${domain}`,
          'publish server.json',
          'logout',
        ]);
      });

      it("refuses a key whose public half isn't the pinned proof, before it signs in", () => {
        const scene = stage({ half: otherHalf });

        const done = scene.run(scene.key);

        expect(done.status).toBe(1);
        expect(done.stderr).toMatch(/^Refused: /);
        expect(scene.log('openssl.log').length).toBeGreaterThan(0);
        expect(scene.log('publisher.log').join('\n')).not.toMatch(/login|publish/);
      });
    });
  },
);
