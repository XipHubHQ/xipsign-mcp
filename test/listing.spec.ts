/**
 * The listing the registry is sent, `server.json`, held to the script that sends it,
 * `scripts/publish.sh`, to the registry's own limits and to this repository.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

/** What the specs read of the listing. */
interface Listing {
  readonly name: string;
  readonly description: string;
  readonly websiteUrl: string;
  readonly icons: readonly { readonly src: string }[];
  readonly repository: { readonly url: string; readonly source: string };
  readonly remotes: readonly { readonly type: string; readonly url: string }[];
}

/** A file of the repository, by its path from the root. */
function read(path: string): Buffer {
  return readFileSync(new URL(`../${path}`, import.meta.url));
}

const bytes = read('server.json');
const listing = JSON.parse(bytes.toString('utf8')) as Listing;
const script = read('scripts/publish.sh').toString('utf8');
const readme = read('README.md').toString('utf8');
const manifest = JSON.parse(read('package.json').toString('utf8')) as { homepage: string };

/** The value the script's one line `<name>=<value>` sets. */
function setting(name: string): string {
  const lines = script.split('\n').filter((line) => line.startsWith(`${name}=`));
  expect(lines, name).toHaveLength(1);
  return lines[0]!.slice(name.length + 1);
}

/** The domain a name in the registry is under: its namespace's labels, the other way round. */
function domainOf(name: string): string {
  return name.split('/')[0]!.split('.').reverse().join('.');
}

describe('the listing', () => {
  it('is the one the publish script is pinned to, byte for byte', () => {
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(setting('listing_sha256'));
  });

  it("keeps its description within the registry's 100 characters", () => {
    // The registry's server.json schema sets the description's maxLength at 100. It is counted here
    // in UTF-8 bytes, which are never fewer than its characters, so it holds however it is counted.
    expect(Buffer.byteLength(listing.description, 'utf8')).toBeLessThanOrEqual(100);
  });

  it('names one server, over https on a host of the domain its name is under', () => {
    expect(listing.remotes).toHaveLength(1);
    const remote = listing.remotes[0]!;
    const url = new URL(remote.url);

    expect(remote.type).toBe('streamable-http');
    expect(url.protocol).toBe('https:');
    expect(url.hostname.endsWith(`.${domainOf(listing.name)}`)).toBe(true);
  });

  it('links a site and icons over https on the domain its name is under', () => {
    const addresses = [listing.websiteUrl, ...listing.icons.map((icon) => icon.src)];

    expect(listing.icons.length).toBeGreaterThan(0);
    for (const address of addresses) {
      const url = new URL(address);
      expect(url.protocol, address).toBe('https:');
      expect(url.hostname, address).toBe(domainOf(listing.name));
    }
  });

  it('names this repository, whose README names its server', () => {
    expect(listing.repository).toEqual({
      url: manifest.homepage.replace(/#readme$/, ''),
      source: 'github',
    });
    expect(readme).toContain(listing.remotes[0]!.url);
  });
});
