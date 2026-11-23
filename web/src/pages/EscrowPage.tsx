import { useCallback, useEffect, useMemo, useState } from 'react';
import { keccak256, type Address } from 'viem';
import { escrowAbi } from '../lib/abi/escrow.generated';
import { compilePolicy, packBits, simulate } from '../lib/circuit';
import { readEscrow, type EscrowView } from '../lib/escrow';
import { analyzePolicy, loadCircuit, type PolicyRow } from '../lib/policy';
import { CUSTOM_TEMPLATE, TEMPLATES, type Template } from '../lib/templates';
import { confirm, errorMessage, publicClient, useWallet } from '../lib/wallet';
import { TruthTable } from '../components/TruthTable';
import { ActionButton, Addr, Amount, Badge, Bit, relativeTime } from '../components/ui';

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

export function EscrowPage({ escrow, id }: { escrow: Address; id: bigint }) {
  const { wallet } = useWallet();
  const [view, setView] = useState<EscrowView | null | undefined>(undefined);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [claimable, setClaimable] = useState(0n);
  const [verify, setVerify] = useState<Verification | { error: string } | null>(null);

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
    const timer = setInterval(reload, 15_000); // time inputs flip without any transaction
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

  if (loadError) return <p className="error">Could not load escrow: {loadError}</p>;
  if (view === undefined) return <p className="muted">Loading escrow #{id.toString()}…</p>;
  if (view === null) return <p>Escrow #{id.toString()} does not exist.</p>;

  const e = view;
  const me = wallet?.address.toLowerCase();
  const isPayer = me === e.payer.toLowerCase();
  const isPayee = me === e.payee.toLowerCase();
  const open = e.status === 'Open';
  const labels = e.inputs.map((_, k) => template?.inputs[k]?.label ?? `Input ${k}`);
  const names = e.inputs.map((_, k) => template?.inputs[k]?.name ?? `in${k}`);
  const base = wallet ? ({ account: wallet.address, chain: wallet.client.chain } as const) : null;

  const write = async (functionName: 'approve' | 'revoke' | 'settle' | 'releaseVoluntarily' | 'refundVoluntarily', k?: number) => {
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
      const bits = e.inputs.map((_, k) => ((e.bits >> k) & 1) === 1);
      const out = simulate(def, bits, resolve);
      const local = { release: out[0], refund: def.nOut === 2 && out[1] && !out[0] };
      setVerify({ pinnedMatches: keccak256(netlist) === e.netlistHash, local, rows: analyzePolicy(def, labels).rows });
    } catch (err) {
      setVerify({ error: errorMessage(err) });
    }
  }

  const outcome = e.outcome;
  return (
    <div className="escrow">
      <div className="escrow-head">
        <div>
          <p className="muted small">Escrow #{e.id.toString()} · created {relativeTime(e.createdAt)}</p>
          <h1>{e.title || 'Untitled escrow'}</h1>
          {template && <p className="muted">{template.title}</p>}
        </div>
        <div className="escrow-amount">
          <Amount value={e.amount} token={e.token} />
          <Badge tone={e.status === 'Open' ? 'info' : e.status === 'Released' ? 'ok' : 'warn'}>{e.status}</Badge>
        </div>
      </div>

      <div className="grid2">
        <section className="card">
          <h2>Parties</h2>
          <dl className="parties">
            <dt>Payer</dt>
            <dd>
              <Addr a={e.payer} you={wallet?.address} />
            </dd>
            <dt>Payee</dt>
            <dd>
              <Addr a={e.payee} you={wallet?.address} />
            </dd>
            <dt>Fee</dt>
            <dd>{e.feeBps / 100}% on release · refunds are free</dd>
          </dl>

          <h2>Signals</h2>
          <ul className="signals">
            {e.inputs.map((inp, k) => {
              const on = ((e.bits >> k) & 1) === 1;
              const mine = inp.kind === 'approval' && inp.approver.toLowerCase() === me;
              return (
                <li key={k} className={on ? 'on' : ''}>
                  <Bit on={on} />
                  <div className="grow">
                    <div>{labels[k]}</div>
                    <div className="muted small">
                      {inp.kind === 'approval' ? (
                        <>
                          signed by <Addr a={inp.approver} you={wallet?.address} />
                        </>
                      ) : (
                        <>
                          {new Date(inp.at * 1000).toLocaleString()} ({relativeTime(inp.at)})
                        </>
                      )}
                    </div>
                  </div>
                  {open && mine && (
                    <ActionButton kind={on ? 'secondary' : 'primary'} run={() => write(on ? 'revoke' : 'approve', k)}>
                      {on ? 'Withdraw' : 'Sign'}
                    </ActionButton>
                  )}
                </li>
              );
            })}
          </ul>
        </section>

        <section className="card">
          <h2>Settlement</h2>
          {!open && <p>This escrow was {e.status.toLowerCase()}.</p>}
          {open && outcome && 'error' in outcome && <p className="error">Circuit cannot be evaluated: {outcome.error}</p>}
          {open && outcome && !('error' in outcome) && (
            <>
              <p className="outcome">
                If settled now:{' '}
                {outcome.release ? (
                  <Badge tone="ok">Release to payee</Badge>
                ) : outcome.refund ? (
                  <Badge tone="warn">Refund to payer</Badge>
                ) : (
                  <Badge tone="muted">Nothing yet, waiting for signals</Badge>
                )}
              </p>
              <p className="muted small">
                Anyone can trigger settlement. The contract feeds the signals above into circuit #{e.circuitId.toString()} on
                processor <Addr a={e.processor} /> and pays out according to its outputs.
              </p>
              <ActionButton run={() => write('settle')} disabled={!wallet || !(outcome.release || outcome.refund)}>
                Settle now
              </ActionButton>
            </>
          )}

          {open && (isPayer || isPayee) && (
            <div className="voluntary">
              <h3>Voluntary exit</h3>
              {isPayer && (
                <>
                  <p className="muted small">You can always release early; this only helps the payee.</p>
                  <ActionButton kind="secondary" run={() => write('releaseVoluntarily')}>
                    Release to payee now
                  </ActionButton>
                </>
              )}
              {isPayee && (
                <>
                  <p className="muted small">You can always return the funds; this only helps the payer.</p>
                  <ActionButton kind="danger" run={() => write('refundVoluntarily')}>
                    Refund the payer
                  </ActionButton>
                </>
              )}
            </div>
          )}

          {claimable > 0n && wallet && (
            <div className="claim">
              <p>
                <Amount value={claimable} token={e.token} /> could not be pushed to you and is waiting.
              </p>
              <ActionButton
                run={async () => {
                  await confirm(await wallet.client.writeContract({ ...base!, address: escrow, abi: escrowAbi, functionName: 'claim', args: [e.token] }));
                  setClaimable(0n);
                }}
              >
                Claim
              </ActionButton>
            </div>
          )}

          <h3>Verify the circuit yourself</h3>
          <p className="muted small">
            Pinned netlist hash <code className="hash">{e.netlistHash}</code>
          </p>
          <ActionButton kind="secondary" run={runVerification}>
            Fetch netlist &amp; simulate locally
          </ActionButton>
          {verify && 'error' in verify && <p className="error">{verify.error}</p>}
          {verify && !('error' in verify) && (
            <div className="verify">
              <p>
                {verify.pinnedMatches ? <Badge tone="ok">Netlist matches pinned hash</Badge> : <Badge tone="bad">Netlist changed since creation</Badge>}{' '}
                {outcome && !('error' in outcome) && (
                  <>
                    {verify.local.release === outcome.release && verify.local.refund === outcome.refund ? (
                      <Badge tone="ok">Local simulation agrees with onchain eval</Badge>
                    ) : (
                      <Badge tone="bad">Local simulation disagrees with onchain eval</Badge>
                    )}
                  </>
                )}
              </p>
              <p className="muted small">Current input bits {packBits(e.inputs.map((_, k) => ((e.bits >> k) & 1) === 1))} (LSB = first signal)</p>
              {verify.rows && <TruthTable labels={names} rows={verify.rows} current={e.bits} />}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
