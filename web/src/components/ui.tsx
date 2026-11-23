import { useEffect, useState, type ReactNode } from 'react';
import { formatUnits, zeroAddress, type Address } from 'viem';
import { EXPLORER, TOKENS, type TokenInfo } from '../config';
import { erc20Abi } from '../lib/abi/tapeout';
import { errorMessage, publicClient } from '../lib/wallet';

export function short(a: string) {
  return `${a.slice(0, 6)}…${a.slice(-4)}`;
}

export function Addr({ a, you }: { a: Address; you?: Address | null }) {
  const isYou = you && a.toLowerCase() === you.toLowerCase();
  return (
    <a className="addr" href={`${EXPLORER}/address/${a}`} target="_blank" rel="noreferrer" title={a}>
      {short(a)}
      {isYou && <span className="you">you</span>}
    </a>
  );
}

const tokenCache = new Map<string, Promise<TokenInfo>>();

export function tokenInfo(address: Address): Promise<TokenInfo> {
  const known = TOKENS.find((t) => (t.address ?? zeroAddress).toLowerCase() === address.toLowerCase());
  if (known) return Promise.resolve(known);
  let p = tokenCache.get(address);
  if (!p) {
    p = Promise.all([
      publicClient.readContract({ address, abi: erc20Abi, functionName: 'symbol' }),
      publicClient.readContract({ address, abi: erc20Abi, functionName: 'decimals' }),
    ]).then(([symbol, decimals]) => ({ address, symbol, decimals }));
    tokenCache.set(address, p);
  }
  return p;
}

export function Amount({ value, token }: { value: bigint; token: Address }) {
  const [info, setInfo] = useState<TokenInfo | null>(null);
  useEffect(() => {
    let live = true;
    tokenInfo(token).then((t) => live && setInfo(t), () => live && setInfo({ address: token, symbol: '?', decimals: 18 }));
    return () => {
      live = false;
    };
  }, [token]);
  if (!info) return <span className="muted">…</span>;
  return (
    <span className="amount">
      {Number(formatUnits(value, info.decimals)).toLocaleString(undefined, { maximumFractionDigits: 6 })} {info.symbol}
    </span>
  );
}

/** Button that runs an async action, disables itself while pending and shows the failure inline. */
export function ActionButton({
  run,
  children,
  kind = 'primary',
  disabled,
  title,
}: {
  run: () => Promise<unknown>;
  children: ReactNode;
  kind?: 'primary' | 'secondary' | 'danger';
  disabled?: boolean;
  title?: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="action">
      <button
        className={`btn ${kind}`}
        disabled={disabled || pending}
        title={title}
        onClick={async () => {
          setPending(true);
          setError(null);
          try {
            await run();
          } catch (e) {
            setError(errorMessage(e));
          } finally {
            setPending(false);
          }
        }}
      >
        {pending ? 'Waiting for confirmation…' : children}
      </button>
      {error && (
        <span className="error" role="alert">
          {error}
        </span>
      )}
    </span>
  );
}

export function Badge({ tone, children }: { tone: 'ok' | 'warn' | 'bad' | 'info' | 'muted'; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{children}</span>;
}

export function relativeTime(unix: number): string {
  const diff = unix - Date.now() / 1000;
  const abs = Math.abs(diff);
  const [n, unit] =
    abs < 3600 ? [Math.round(abs / 60), 'min'] : abs < 86400 ? [Math.round(abs / 3600), 'h'] : [Math.round(abs / 86400), 'd'];
  return diff >= 0 ? `in ${n} ${unit}` : `${n} ${unit} ago`;
}

export function Bit({ on }: { on: boolean }) {
  return <span className={`bit ${on ? 'on' : 'off'}`}>{on ? '1' : '0'}</span>;
}
