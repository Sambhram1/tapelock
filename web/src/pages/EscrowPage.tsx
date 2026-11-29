import { useCallback, useEffect, useMemo, useState } from 'react';
import { keccak256, type Address } from 'viem';
import { EXPLORER } from '../config';
import { escrowAbi } from '../lib/abi/escrow.generated';
import { compilePolicy, simulate } from '../lib/circuit';
import { describeRule, negatedInputs } from '../lib/describe';
import { readEscrow, type EscrowInput, type EscrowView } from '../lib/escrow';
import { analyzePolicy, loadCircuit, type PolicyRow } from '../lib/policy';
import { CUSTOM_TEMPLATE, TEMPLATES, type InputSpec, type Template } from '../lib/templates';
import { confirm, errorMessage, publicClient, useWallet } from '../lib/wallet';
import { Rule } from '../components/Rule';
import { TruthTable } from '../components/TruthTable';
import { ActionButton, Addr, Amount, Badge, duration, Icon, relativeTime } from '../components/ui';
import { StatusBadge } from './Home';

/** Recover human labels by matching the pinned netlist against the known templates. */
function matchTemplate(e: EscrowView): Template | null {
  for (const t of [...TEMPLATES, CUSTOM_TEMPLATE]) {
    if (t.inputs.length !== e.nIn) continue;
    if (t.fixedCircuit) {
      if (t.fixedCircuit.processor.toLowerCase() === e.processor.toLowerCase() && t.fixedCircuit.id === e.circuitId) return t;
      continue;
    }
    try {
      const p = compilePolicy({ inputs: t.inputs.map((i) => i.name), release: t.release, refund: t.refund });
      if (keccak256(p.netlist) === e.netlistHash) return t;
    } catch {
      /* template not compilable for this shape */
    }
  }
  return null;
}

type Verification = { pinnedMatches: boolean; local: { release: boolean; refund: boolean }; rows: PolicyRow[] | null };
type Write = 'approve' | 'revoke' | 'settle' | 'releaseVoluntarily' | 'refundVoluntarily';

/** Re-render every `ms` so countdowns stay current between chain reads. */
function useNow(ms: number) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now() / 1000), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export function EscrowPage({ escrow, id }: { escrow: Address; id: bigint }) {
  const { wallet, connect } = useWallet();
  const [view, setView] = useState<EscrowView | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [claimable, setClaimable] = useState(0n);
  const [verify, setVerify] = useState<Verification | { error: string } | null>(null);
  const now = useNow(30_000);

  const reload = useCallback(async () => {
    try {
      setView(await readEscrow(escrow, id));
      setLoadError(null);
    } catch (e) {
      setLoadError(errorMessage(e));
    }
  }, [escrow, id]);

  useEffect(() => {
    reload();
    const timer = setInterval(reload, 15_000); // deadlines flip without any transaction
    return () => clearInterval(timer);
  }, [reload]);

  useEffect(() => {
    if (!wallet || !view) return;
    let live = true;
    publicClient
      .readContract({ address: escrow, abi: escrowAbi, functionName: 'claimable', args: [view.token, wallet.address] })
      .then((v) => live && setClaimable(v));
    return () => {
      live = false;
    };
  }, [wallet, view, escrow]);

  const template = useMemo(() => (view ? matchTemplate(view) : null), [view]);

  if (loadError)
    return (
      <div className="not-found">
        <h1>Couldn’t load this escrow</h1>
        <p className="notice bad">{loadError}</p>
        <button className="btn secondary" onClick={reload}>
          Try again
        </button>
      </div>
    );
  if (view === undefined)
    return (
      <div aria-busy>
        <p className="eyebrow">Escrow #{id.toString()}</p>
        <div className="list">
          <div className="skeleton" />
          <div className="skeleton" />
          <div className="skeleton" />
        </div>
      </div>
    );
  if (view === null)
    return (
      <div className="not-found">
        <h1>Escrow #{id.toString()} doesn’t exist</h1>
        <p className="muted">
          Check the link, or <a href="#/">go to your escrows</a>.
        </p>
      </div>
    );

  const e = view;
  const me = wallet?.address.toLowerCase();
  const isPayer = me === e.payer.toLowerCase();
  const isPayee = me === e.payee.toLowerCase();
  const open = e.status === 'Open';
  const parties = template?.parties ?? { payer: 'Payer', payee: 'Payee' };
  const specs: InputSpec[] = e.inputs.map(
    (inp, k) =>
      template?.inputs[k] ??
      (inp.kind === 'after'
        ? { name: `in${k}`, label: `Deadline ${k + 1}`, kind: 'after', defaultDays: 0 }
        : { name: `in${k}`, label: `Approval ${k + 1}`, kind: 'approval', role: 'custom' }),
  );
  const isOn = (k: number) => ((e.bits >> k) & 1) === 1;
  const state = Object.fromEntries(specs.map((s, k) => [s.name, isOn(k)]));
  const releaseRule = template ? describeRule(template.release) : null;
  const refundRule = template ? describeRule(template.refund) : null;
  // Signing these holds the payout back (a dispute, say), so they are never the prominent action.
  const blocking = negatedInputs(releaseRule);
  const base = wallet ? ({ account: wallet.address, chain: wallet.client.chain } as const) : null;

  const write = async (functionName: Write, k?: number) => {
    if (!wallet || !base) throw new Error('Connect a wallet first');
    const hash =
      functionName === 'approve' || functionName === 'revoke'
        ? await wallet.client.writeContract({ ...base, address: escrow, abi: escrowAbi, functionName, args: [id, k!] })
        : await wallet.client.writeContract({ ...base, address: escrow, abi: escrowAbi, functionName, args: [id] });
    await confirm(hash);
    await reload();
  };

  async function runVerification() {
    setVerify(null);
    try {
      const { def, netlist, resolve } = await loadCircuit({ processor: e.processor, id: e.circuitId });
      const bits = e.inputs.map((_, k) => isOn(k));
      const out = simulate(def, bits, resolve);
      const local = { release: out[0], refund: def.nOut === 2 && out[1] && !out[0] };
      setVerify({ pinnedMatches: keccak256(netlist) === e.netlistHash, local, rows: analyzePolicy(def, specs.map((s) => s.label)).rows });
    } catch (err) {
      setVerify({ error: errorMessage(err) });
    }
  }

  const detail = (name: string) => {
    const k = specs.findIndex((s) => s.name === name);
    return k < 0 ? null : <InputWho input={e.inputs[k]} you={wallet?.address} now={now} />;
  };

  return (
    <div className="escrow">
      <header className="escrow-head">
        <div>
          <p className="eyebrow">
            Escrow #{e.id.toString()} · {template?.title ?? 'Custom rule'} · opened {relativeTime(e.createdAt)}
          </p>
          <h1>{e.title || 'Untitled escrow'}</h1>
          <div className="parties-line">
            <span>
              <span className="party-role">{parties.payer}</span>
              <Addr a={e.payer} you={wallet?.address} />
            </span>
            <Icon name="arrow" />
            <span>
              <span className="party-role">{parties.payee}</span>
              <Addr a={e.payee} you={wallet?.address} />
            </span>
          </div>
        </div>
        <div className="big-amount">
          <Amount value={e.amount} token={e.token} />
          <StatusBadge e={e} />
        </div>
      </header>

      <div className="escrow-grid">
        <div>
          <NextStep e={e} specs={specs} blocking={blocking} parties={parties} me={me} connected={!!wallet} connect={connect} write={write} now={now} />

          {(releaseRule || refundRule) && (
            <section className="card" style={{ marginBottom: '1.5rem' }}>
              <h2 style={{ marginBottom: '1rem' }}>The rule</h2>
              {releaseRule && (
                <Rule verb={`Pays the ${parties.payee.toLowerCase()}`} tone="release" condition={releaseRule} inputs={specs} state={open ? state : undefined} detail={detail} />
              )}
              {refundRule && (
                <Rule verb={`Refunds the ${parties.payer.toLowerCase()}`} tone="refund" condition={refundRule} inputs={specs} state={open ? state : undefined} detail={detail} />
              )}
              {!refundRule && <p className="muted small">No automatic refund. The {parties.payee.toLowerCase()} can always send the money back.</p>}
            </section>
          )}

          <section className="card">
            <h2>Approvals and deadlines</h2>
            <ul className="signals">
              {e.inputs.map((inp, k) => {
                const on = isOn(k);
                const mine = inp.kind === 'approval' && inp.approver.toLowerCase() === me;
                return (
                  <li key={k} className={on ? 'on' : ''}>
                    <span className="signal-state" aria-label={on ? 'done' : 'not yet'}>
                      {on ? <Icon name="check" size={14} /> : inp.kind === 'after' ? <Icon name="clock" size={14} /> : null}
                    </span>
                    <div>
                      <div className="signal-label">{specs[k].label}</div>
                      <div className="muted small">
                        <InputWho input={inp} you={wallet?.address} now={now} />
                      </div>
                    </div>
                    {open && mine && (
                      <ActionButton kind={on || blocking.has(specs[k].name) ? 'secondary' : 'primary'} run={() => write(on ? 'revoke' : 'approve', k)}>
                        {on ? 'Undo' : 'Sign'}
                      </ActionButton>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        </div>

        <aside className="side">
          <section className="card">
            <h2>Details</h2>
            <dl className="kv">
              <dt>Locked</dt>
              <dd>
                <Amount value={e.amount} token={e.token} />
              </dd>
              <dt>Fee</dt>
              <dd>{e.feeBps / 100}% on payout, refunds free</dd>
              <dt>Opened</dt>
              <dd>{new Date(e.createdAt * 1000).toLocaleDateString(undefined, { dateStyle: 'medium' })}</dd>
              <dt>Contract</dt>
              <dd>
                <Addr a={escrow} />
              </dd>
            </dl>
          </section>

          {open && (isPayer || isPayee) && (
            <section className="card">
              <h2>Settle it between you</h2>
              {isPayer && (
                <>
                  <p className="small muted">Happy already? You can pay the {parties.payee.toLowerCase()} right now, whatever the rule says.</p>
                  <ActionButton kind="secondary" run={() => write('releaseVoluntarily')}>
                    Pay the {parties.payee.toLowerCase()} now
                  </ActionButton>
                </>
              )}
              {isPayee && (
                <>
                  <p className="small muted">You can return the money to the {parties.payer.toLowerCase()} at any time.</p>
                  <ActionButton kind="danger" run={() => write('refundVoluntarily')}>
                    Refund the {parties.payer.toLowerCase()}
                  </ActionButton>
                </>
              )}
            </section>
          )}

          {claimable > 0n && wallet && (
            <section className="card">
              <h2>Money waiting for you</h2>
              <p className="small">
                <Amount value={claimable} token={e.token} /> couldn’t be sent to your wallet automatically.
              </p>
              <ActionButton
                run={async () => {
                  await confirm(await wallet.client.writeContract({ ...base!, address: escrow, abi: escrowAbi, functionName: 'claim', args: [e.token] }));
                  setClaimable(0n);
                }}
              >
                Withdraw
              </ActionButton>
            </section>
          )}

          <section className="card">
            <h2>
              <Icon name="shield" /> Check it yourself
            </h2>
            <p className="small muted">
              Download the circuit this escrow was locked with and run it in your browser. Nothing is sent anywhere.
            </p>
            <ActionButton kind="secondary" run={runVerification} pendingLabel="Running the circuit…">
              Run the check
            </ActionButton>
            {verify && 'error' in verify && <p className="error">{verify.error}</p>}
            {verify && !('error' in verify) && (
              <div className="verify-result">
                {verify.pinnedMatches ? <Badge tone="ok">Circuit is the one locked in</Badge> : <Badge tone="bad">Circuit changed since locking</Badge>}
                {e.outcome &&
                  !('error' in e.outcome) &&
                  (verify.local.release === e.outcome.release && verify.local.refund === e.outcome.refund ? (
                    <Badge tone="ok">Your result matches the chain</Badge>
                  ) : (
                    <Badge tone="bad">Your result differs from the chain</Badge>
                  ))}
              </div>
            )}
            <details className="more">
              <summary>Technical details</summary>
              <div className="more-body">
                <dl className="kv small">
                  <dt>Circuit</dt>
                  <dd>
                    <a href={`${EXPLORER}/address/${e.processor}`} target="_blank" rel="noreferrer">
                      #{e.circuitId.toString()}
                    </a>{' '}
                    on <Addr a={e.processor} />
                  </dd>
                  <dt>Inputs now</dt>
                  <dd className="mono">{e.bits.toString(2).padStart(e.nIn, '0')}</dd>
                </dl>
                <p className="small muted" style={{ marginTop: '0.8rem' }}>
                  Pinned netlist hash
                </p>
                <code className="small" style={{ overflowWrap: 'anywhere' }}>
                  {e.netlistHash}
                </code>
                {verify && !('error' in verify) && verify.rows && (
                  <TruthTable labels={specs.map((s) => s.name)} rows={verify.rows} current={e.bits} />
                )}
              </div>
            </details>
          </section>
        </aside>
      </div>
    </div>
  );
}

function InputWho({ input, you, now }: { input: EscrowInput; you?: Address | null; now: number }) {
  if (input.kind === 'after') {
    const when = new Date(input.at * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
    return <>{input.at > now ? `${when} · in ${duration(input.at - now)}` : `${when} · passed`}</>;
  }
  return (
    <>
      signed by <Addr a={input.approver} you={you} />
    </>
  );
}

function NextStep({
  e,
  specs,
  blocking,
  parties,
  me,
  connected,
  connect,
  write,
  now,
}: {
  e: EscrowView;
  specs: InputSpec[];
  blocking: Set<string>;
  parties: { payer: string; payee: string };
  me?: string;
  connected: boolean;
  connect: () => void;
  write: (f: Write, k?: number) => Promise<void>;
  now: number;
}) {
  const payee = parties.payee.toLowerCase();
  const payer = parties.payer.toLowerCase();
  if (e.status === 'Released')
    return (
      <section className="next done">
        <h2>Paid out</h2>
        <p>
          The money went to the {payee}. This escrow is closed.
        </p>
      </section>
    );
  if (e.status === 'Refunded')
    return (
      <section className="next done">
        <h2>Refunded</h2>
        <p>The money went back to the {payer}. This escrow is closed.</p>
      </section>
    );
  const o = e.outcome;
  if (o && 'error' in o)
    return (
      <section className="next">
        <h2>The rule can’t be run right now</h2>
        <p className="notice bad">{o.error}</p>
      </section>
    );
  if (o?.release || o?.refund)
    return (
      <section className={`next ${o.release ? 'go' : 'back'}`}>
        <h2>{o.release ? `Ready to pay the ${payee}` : `Ready to refund the ${payer}`}</h2>
        <p>
          The rule is met. Anyone can finish it: the contract runs the circuit once more and sends the money
          {o.release ? ` to the ${payee}` : ` back to the ${payer}`}.
        </p>
        <div className="actions">
          {connected ? (
            <ActionButton kind={o.release ? 'go' : 'primary'} run={() => write('settle')}>
              {o.release ? 'Pay out now' : 'Refund now'}
            </ActionButton>
          ) : (
            <button className="btn primary" onClick={connect}>
              Connect wallet to finish
            </button>
          )}
        </div>
      </section>
    );

  const mine = e.inputs
    .map((inp, k) => ({ inp, k }))
    .filter(({ inp, k }) => inp.kind === 'approval' && inp.approver.toLowerCase() === me && ((e.bits >> k) & 1) === 0);
  const nextDeadline = e.inputs
    .map((inp, k) => ({ inp, k }))
    .filter((x): x is { inp: Extract<EscrowInput, { kind: 'after' }>; k: number } => x.inp.kind === 'after' && x.inp.at > now)
    .sort((a, b) => a.inp.at - b.inp.at)[0];

  return (
    <section className="next">
      <h2>{mine.length ? 'Waiting on you' : 'Waiting'}</h2>
      {mine.length ? (
        <p>Each signature is a small transaction from your wallet. Only sign what has actually happened.</p>
      ) : (
        <p>
          Nothing moves until the rule below is met.
          {nextDeadline && (
            <>
              {' '}
              Next: <strong>{specs[nextDeadline.k].label.toLowerCase()}</strong> in {duration(nextDeadline.inp.at - now)}.
            </>
          )}
          {!connected && ' Connect your wallet if you need to sign something.'}
        </p>
      )}
      {mine.length > 0 && (
        <div className="actions">
          {mine.map(({ k }) => (
            <ActionButton key={k} kind={blocking.has(specs[k].name) ? 'secondary' : 'primary'} run={() => write('approve', k)}>
              Sign: {specs[k].label.toLowerCase()}
            </ActionButton>
          ))}
        </div>
      )}
      {!connected && (
        <div className="actions">
          <button className="btn secondary" onClick={connect}>
            Connect wallet
          </button>
        </div>
      )}
    </section>
  );
}

