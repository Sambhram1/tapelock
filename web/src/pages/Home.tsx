import { useEffect, useState } from 'react';
import type { Address } from 'viem';
import { listInvolved, readEscrow, type EscrowView } from '../lib/escrow';
import { errorMessage, useWallet } from '../lib/wallet';
import { Amount, Badge, relativeTime } from '../components/ui';

export function Home({ escrow }: { escrow: Address }) {
  const { wallet, connect } = useWallet();
  const [items, setItems] = useState<EscrowView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!wallet) return setItems(null);
    let live = true;
    listInvolved(escrow, wallet.address)
      .then((ids) => Promise.all(ids.map((id) => readEscrow(escrow, id))))
      .then((xs) => live && setItems(xs.filter((x): x is EscrowView => !!x)))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [wallet, escrow]);

  return (
    <div className="home">
      <section className="hero">
        <h1>Escrow that runs on a circuit, not on trust.</h1>
        <p className="lead">
          TapeLock holds a payment until a rule you choose says who gets it. The rule (approvals, deadlines, disputes) is compiled to
          NAND gates and taped out as a TapeOut circuit on X Layer. Anyone can settle, nobody can change the rule, and every outcome can
          be re-checked in your browser.
        </p>
        <ol className="how">
          <li>
            <strong>Pick a rule</strong>
            <span>Milestone, buyer protection, deadline deposit, 2-of-3 committee, or write your own.</span>
          </li>
          <li>
            <strong>Lock funds</strong>
            <span>OKB or USD₮0. The circuit’s netlist hash is pinned to the escrow.</span>
          </li>
          <li>
            <strong>Signal &amp; settle</strong>
            <span>Parties sign their inputs; time inputs flip by themselves. Settlement executes the circuit onchain.</span>
          </li>
        </ol>
        <a className="btn primary" href="#/new">
          Create an escrow
        </a>
      </section>

      <section>
        <h2>Your escrows</h2>
        {!wallet && (
          <p>
            <button className="btn secondary" onClick={connect}>
              Connect wallet
            </button>{' '}
            <span className="muted">to see escrows where you pay, get paid, or sign.</span>
          </p>
        )}
        {error && <p className="error">{error}</p>}
        {wallet && !items && !error && <p className="muted">Loading…</p>}
        {items?.length === 0 && <p className="muted">Nothing yet. Escrows where you are payer, payee or a signer will show up here.</p>}
        <div className="list">
          {items?.map((e) => {
            const role =
              e.payer === wallet?.address ? 'You pay' : e.payee === wallet?.address ? 'You get paid' : 'You sign';
            const ready = e.outcome && !('error' in e.outcome) && (e.outcome.release || e.outcome.refund);
            return (
              <a key={e.id.toString()} className="item card" href={`#/e/${e.id}`}>
                <div>
                  <strong>{e.title || `Escrow #${e.id}`}</strong>
                  <div className="muted small">
                    #{e.id.toString()} · {role} · {relativeTime(e.createdAt)}
                  </div>
                </div>
                <div className="right">
                  <Amount value={e.amount} token={e.token} />
                  {e.status === 'Open' ? (
                    ready ? <Badge tone="ok">Ready to settle</Badge> : <Badge tone="info">Open</Badge>
                  ) : (
                    <Badge tone={e.status === 'Released' ? 'ok' : 'warn'}>{e.status}</Badge>
                  )}
                </div>
              </a>
            );
          })}
        </div>
      </section>
    </div>
  );
}
