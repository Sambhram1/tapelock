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
  pendingLabel = 'Confirm in your wallet…',
  block,
}: {
  run: () => Promise<unknown>;
  children: ReactNode;
  kind?: 'primary' | 'secondary' | 'danger' | 'go';
  disabled?: boolean;
  title?: string;
  pendingLabel?: ReactNode;
  block?: boolean;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <span className={`action${block ? ' block' : ''}`}>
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
        {pending ? (
          <>
            <span className="spinner" aria-hidden /> {pendingLabel}
          </>
        ) : (
          children
        )}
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

const ICONS = {
  check: <path d="M4 10.5l3.5 3.5L16 5.5" />,
  dot: <circle cx="10" cy="10" r="5.5" />,
  clock: (
    <>
      <circle cx="10" cy="10" r="7" />
      <path d="M10 6v4.2l2.8 1.8" />
    </>
  ),
  sign: <path d="M4 15.5l1-3.6 7.6-7.6a1.8 1.8 0 012.6 2.6L7.6 14.5zM3.5 17.5h13" />,
  arrow: <path d="M4 10h12M11 5l5 5-5 5" />,
  external: <path d="M8 4H4.5v11.5H16V12M11 4h5v5M16 4l-7 7" />,
  lock: (
    <>
      <rect x="4" y="9" width="12" height="8.5" rx="1.5" />
      <path d="M6.8 9V6.5a3.2 3.2 0 016.4 0V9" />
    </>
  ),
  chip: (
    <>
      <rect x="5" y="5" width="10" height="10" rx="1" />
      <path d="M8 2.5v2.5M12 2.5v2.5M8 15v2.5M12 15v2.5M2.5 8h2.5M2.5 12h2.5M15 8h2.5M15 12h2.5" />
    </>
  ),
  shield: <path d="M10 2.5l6 2.3v4.6c0 3.9-2.6 6.7-6 8.1-3.4-1.4-6-4.2-6-8.1V4.8z" />,
} as const;

export function Icon({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg className={`icon icon-${name}`} width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      {ICONS[name]}
    </svg>
  );
}

/** The mark: a NAND gate, the only gate a TapeOut circuit is made of. */
export function Logo() {
  return (
    <svg className="logo-mark" viewBox="0 0 32 32" width="28" height="28" aria-hidden>
      <rect width="32" height="32" rx="7" fill="var(--ink)" />
      <path d="M8 9h7a7 7 0 010 14H8z" fill="none" stroke="var(--paper)" strokeWidth="2.2" strokeLinejoin="round" />
      <circle cx="24.5" cy="16" r="2.3" fill="var(--accent)" />
    </svg>
  );
}

/** "3d 4h", "12 min", for countdowns. */
export function duration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}
