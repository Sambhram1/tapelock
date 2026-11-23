import { useSyncExternalStore } from 'react';

// Hash routing: the app is served as static files from DeWEB/IPFS-style hosts with no server rewrites.
export type Route = { page: 'home' } | { page: 'new' } | { page: 'escrow'; id: bigint } | { page: 'setup' } | { page: 'notfound' };

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  if (path === '/') return { page: 'home' };
  if (path === '/new') return { page: 'new' };
  if (path === '/setup') return { page: 'setup' };
  const m = /^\/e\/(\d{1,30})$/.exec(path);
  if (m) return { page: 'escrow', id: BigInt(m[1]) };
  return { page: 'notfound' };
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb);
  return () => window.removeEventListener('hashchange', cb);
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => window.location.hash);
  return parseRoute(hash);
}

export function navigate(path: string) {
  window.location.hash = path;
}
