import { describe, expect, it } from 'vitest';

// Writes must sign with the client's account (see `writer` in wallet.tsx). Passing the bare address
// makes viem call eth_sendTransaction, which fails for the in-app dev key on any node that hasn't
// unlocked it.
const sources = import.meta.glob<string>(['../**/*.{ts,tsx}', '!../**/*.test.ts'], { query: '?raw', import: 'default', eager: true });

describe('contract writes', () => {
  it('scans the app sources', () => {
    expect(Object.keys(sources).length).toBeGreaterThan(10);
  });

  it('never pass a bare wallet address as the signing account', () => {
    const offenders = Object.entries(sources)
      .filter(([, text]) => /account:\s*(wallet\.address|account\b)/.test(text))
      .map(([path]) => path);
    expect(offenders).toEqual([]);
  });
});
