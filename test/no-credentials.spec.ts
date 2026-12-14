import { describe, expect, it } from 'vitest';
import { credentialShaped, strip } from './no-credentials.js';

describe('the environment every spec runs in', () => {
  it('holds no variable shaped like a credential or named for XipSign', () => {
    expect(Object.keys(process.env).filter(credentialShaped)).toEqual([]);
  });

  it('loses a key, a token and the XipSign variables, and keeps the rest', () => {
    const env = {
      XIPSIGN_KEY: 'stand-in',
      XIPSIGN_BASE_URL: 'stand-in',
      GITHUB_TOKEN: 'stand-in',
      PATH: '/usr/bin',
      HOME: '/home/someone',
    };

    expect(strip(env).sort()).toEqual(['GITHUB_TOKEN', 'XIPSIGN_BASE_URL', 'XIPSIGN_KEY']);
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/home/someone' });
  });
});
