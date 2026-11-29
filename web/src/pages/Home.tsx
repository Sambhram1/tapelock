import { useEffect, useState } from 'react';
import type { Address } from 'viem';
import { Rule } from '../components/Rule';
import { Amount, Badge, Icon, relativeTime } from '../components/ui';
import { compilePolicy } from '../lib/circuit';
import { describeRule } from '../lib/describe';
import { listInvolved, readEscrow, type EscrowView } from '../lib/escrow';
import { TEMPLATES } from '../lib/templates';
import { errorMessage, useWallet } from '../lib/wallet';

const SAMPLE = TEMPLATES[0];

export function Home({ escrow }: { escrow: Address }) {
  return (
    <div className="home">
      <section className="hero">
        <div>
          <p className="eyebrow">Escrow on X Layer</p>
          <h1>
            Paid when the work is done. <span>Refunded when it isn’t.</span>
          </h1>
          <p className="lead">
            Lock a payment with a rule you can both read, like “the client accepts, or a week passes without a dispute”. The rule is
            etched into a TapeOut circuit, so nobody can bend it later. Not the other side, and not us.
          </p>
          <div className="cta">
            <a className="btn primary big" href="#/new">
              Create an escrow <Icon name="arrow" />
            </a>
            <a className="btn secondary big" href="#/how">
              How it works
            </a>
          </div>
        </div>
        <SampleTicket />
      </section>

      <YourEscrows escrow={escrow} />

      <section className="section">
        <div className="section-head">
          <h2>Start from a deal you already do</h2>
        </div>
        <div className="uses">
          {TEMPLATES.map((t) => (
            <a key={t.id} className="use" href={`#/new/${t.id}`}>
              <strong>{t.title}</strong>
              <span>{t.summary}</span>
              <span className="use-who">{t.audience}</span>
            </a>
          ))}
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>How it works</h2>
          <a href="#/how" className="small">
            The full walkthrough
          </a>
        </div>
        <div className="steps">
          <div>
            <h3>Agree on the rule</h3>
            <p>Pick a deal type and fill in who is involved. You see the rule in plain words before anything is signed.</p>
          </div>
          <div>
            <h3>Lock the money</h3>
            <p>OKB or USD₮0 moves into the escrow contract. The rule’s circuit is pinned to it and can’t be swapped afterwards.</p>
          </div>
          <div>
            <h3>Approve, or let time pass</h3>
            <p>Each side signs with their wallet, and deadlines tick over on their own. Once the rule is met, anyone can pay it out.</p>
          </div>
        </div>
        <div className="facts">
          <div>
            <strong>0.5%</strong>
            <span>fee when money is paid out. Refunds are free.</span>
          </div>
          <div>
            <strong>No middleman</strong>
            <span>Settlement runs the circuit onchain. Nobody holds a key to the funds.</span>
          </div>
          <div>
            <strong>Checkable</strong>
            <span>Every escrow can be re-run in your browser against the circuit it was locked with.</span>
          </div>
        </div>
      </section>
    </div>
  );
}

function SampleTicket() {
  const release = describeRule(SAMPLE.release)!;
  const refund = describeRule(SAMPLE.refund)!;
  const gates = compilePolicy({ inputs: SAMPLE.inputs.map((i) => i.name), release: SAMPLE.release, refund: SAMPLE.refund }).gates.length;
  return (
    <div className="ticket" aria-label="Example escrow">
      <div className="ticket-head">
        <div>
          <p className="eyebrow" style={{ margin: 0 }}>
            Example · {SAMPLE.title}
          </p>
          <div className="ticket-amount">1,200 USD₮0</div>
        </div>
        <Badge tone="info">In progress</Badge>
      </div>
      <div className="ticket-body">
        <Rule verb="Pays the freelancer" tone="release" condition={release} inputs={SAMPLE.inputs} />
        <Rule verb="Refunds the client" tone="refund" condition={refund} inputs={SAMPLE.inputs} />
      </div>
      <div className="ticket-foot">
        <span>TapeOut circuit · {gates} NAND gates</span>
        <span>X Layer</span>
      </div>
    </div>
  );
}

function YourEscrows({ escrow }: { escrow: Address }) {
  const { wallet } = useWallet();
  const [items, setItems] = useState<EscrowView[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setItems(null);
    setError(null);
    if (!wallet) return;
    let live = true;
    listInvolved(escrow, wallet.address)
      .then((ids) => Promise.all(ids.map((id) => readEscrow(escrow, id))))
      .then((xs) => live && setItems(xs.filter((x): x is EscrowView => !!x)))
      .catch((e) => live && setError(errorMessage(e)));
    return () => {
      live = false;
    };
  }, [wallet, escrow]);

  // First-time visitors see the product, not an empty list; the header has the connect button.
  if (!wallet) return null;
  return (
    <section className="section">
      <div className="section-head">
        <h2>Your escrows</h2>
        {items && items.length > 0 && (
          <a href="#/new" className="small">
            New escrow
          </a>
        )}
      </div>
      {error ? (
        <p className="notice bad">Couldn’t load your escrows: {error}</p>
      ) : !items ? (
        <div className="list" aria-busy>
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      ) : items.length === 0 ? (
        <div className="empty">
          <p>No escrows yet. Ones where you pay, get paid or sign will show up here.</p>
          <a className="btn primary" href="#/new">
            Create your first escrow
          </a>
        </div>
      ) : (
        <div className="list">
          {items.map((e) => {
            const me = wallet.address.toLowerCase();
            const role = e.payer.toLowerCase() === me ? 'You pay' : e.payee.toLowerCase() === me ? 'You get paid' : 'You sign';
            return (
              <a key={e.id.toString()} className="item" href={`#/e/${e.id}`}>
                <div>
                  <div className="item-title">{e.title || `Escrow #${e.id}`}</div>
                  <div className="muted small">
                    {role} · #{e.id.toString()} · {relativeTime(e.createdAt)}
                  </div>
                </div>
                <Amount value={e.amount} token={e.token} />
                <StatusBadge e={e} />
              </a>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function StatusBadge({ e }: { e: EscrowView }) {
  if (e.status === 'Released') return <Badge tone="ok">Paid out</Badge>;
  if (e.status === 'Refunded') return <Badge tone="warn">Refunded</Badge>;
  const o = e.outcome;
  if (o && !('error' in o) && o.release) return <Badge tone="ok">Ready to pay out</Badge>;
  if (o && !('error' in o) && o.refund) return <Badge tone="warn">Ready to refund</Badge>;
  return <Badge tone="info">In progress</Badge>;
}
