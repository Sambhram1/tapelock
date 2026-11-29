import { useSyncExternalStore } from 'react';

// Hash routing: the app is served as static files from DeWEB/IPFS-style hosts with no server rewrites.
export type Route = { page: 'home' } | { page: 'new'; template?: string } | { page: 'escrow'; id: bigint } | { page: 'setup' } | { page: 'how' } | { page: 'notfound' };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  if (path === '/') return { page: 'home' };
  if (path === '/new') return { page: 'new' };
  const t = /^\/new\/([a-z-]{1,40})$/.exec(path);
  if (t) return { page: 'new', template: t[1] };
  if (path === '/setup') return { page: 'setup' };
  // `#how` is the old in-page anchor; keep those links working.
  if (path === '/how' || path === 'how') return { page: 'how' };
  const m = /^\/e\/(\d{1,30})$/.exec(path);
  if (m) return { page: 'escrow', id: BigInt(m[1]) };
  return { page: 'notfound' };
}

function subscribe(cb: () => void) {
  // A new page starts at the top, like a normal link would.
  const onChange = () => {
    window.scrollTo(0, 0);
    cb();
  };
  window.addEventListener('hashchange', onChange);
  return () => window.removeEventListener('hashchange', onChange);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}

export function navigate(path: string) {
  window.location.hash = path;
}
