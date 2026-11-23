import { useEffect, useMemo, useState } from 'react';
import { formatUnits, getAddress, isAddress, parseEventLogs, parseUnits, zeroAddress, type Address } from 'viem';
import { TOKENS } from '../config';
import { escrowAbi } from '../lib/abi/escrow.generated';
import { erc20Abi } from '../lib/abi/tapeout';
import { compilePolicy, type CompiledPolicy } from '../lib/circuit';
import {
  analyzePolicy,
  canAffordTapeOut,
  circuitImplements,
  findRegisteredCircuit,
  quoteTapeOut,
  tapeOutPolicy,
  type CircuitRef,
  type TapeOutQuote,
  TAPEOUT_STEP_LABEL,
  type TapeOutStep,
} from '../lib/policy';
import { CUSTOM_TEMPLATE, TEMPLATES, type InputSpec, type Role, type Template } from '../lib/templates';
import { confirm, errorMessage, publicClient, useWallet } from '../lib/wallet';
import { TruthTable } from '../components/TruthTable';
import { ActionButton, Addr, Badge } from '../components/ui';
import { navigate } from '../router';
import { NET, TAPEOUT_PROCESSOR } from '../config';

type CircuitState =
  | { s: 'idle' }
  | { s: 'checking' }
  | { s: 'ready'; ref: CircuitRef; source: 'registry' | 'fixed' | 'taped' }
  | { s: 'missing' }
  | { s: 'mismatch' }
  | { s: 'error'; message: string };

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultTimes(inputs: InputSpec[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of inputs) if (i.kind === 'after') out[i.name] = toLocalInput(new Date(Date.now() + i.defaultDays * 86400_000));
  return out;
}

export function Create({ escrow }: { escrow: Address }) {
  const { wallet, connect } = useWallet();
  const [template, setTemplate] = useState<Template>(TEMPLATES[0]);
  const [custom, setCustom] = useState<Template>(CUSTOM_TEMPLATE);
  const t = template.id === 'custom' ? custom : template;

  const [title, setTitle] = useState('');
  const [payee, setPayee] = useState('');
  const [arbiter, setArbiter] = useState('');
  const [customApprovers, setCustomApprovers] = useState<Record<string, string>>({});
  const [times, setTimes] = useState<Record<string, string>>(() => defaultTimes(TEMPLATES[0].inputs));
  const [tokenIdx, setTokenIdx] = useState(0);
  const [amount, setAmount] = useState('');
  const [circuit, setCircuit] = useState<CircuitState>({ s: 'idle' });
  const [quote, setQuote] = useState<TapeOutQuote | null>(null);
  const [step, setStep] = useState<TapeOutStep | null>(null);

  const pick = (next: Template) => {
    setTemplate(next);
    setTimes(defaultTimes(next.id === 'custom' ? custom.inputs : next.inputs));
  };

  // ---------------------------------------------------------------- policy
  const compiled = useMemo((): { policy: CompiledPolicy } | { error: string } => {
    try {
      return { policy: compilePolicy({ inputs: t.inputs.map((i) => i.name), release: t.release, refund: t.refund }) };
    } catch (e) {
      return { error: errorMessage(e) };
    }
  }, [t]);
  const policy = 'policy' in compiled ? compiled.policy : null;
  const analysis = useMemo(() => (policy ? analyzePolicy(policy, t.inputs.map((i) => i.label)) : null), [policy, t]);

  // Resolve which onchain circuit implements this policy: a pinned ecosystem circuit, the registry, or none yet.
  useEffect(() => {
    if (!policy) return setCircuit({ s: 'idle' });
    let live = true;
    setCircuit({ s: 'checking' });
    (async () => {
      if (t.fixedCircuit) {
        const ok = await circuitImplements(t.fixedCircuit, policy);
        return ok ? ({ s: 'ready', ref: t.fixedCircuit, source: 'fixed' } as const) : ({ s: 'mismatch' } as const);
      }
      const ref = await findRegisteredCircuit(escrow, policy);
      return ref ? ({ s: 'ready', ref, source: 'registry' } as const) : ({ s: 'missing' } as const);
    })().then(
      (c) => live && setCircuit(c),
      (e) => live && setCircuit({ s: 'error', message: errorMessage(e) }),
    );
    return () => {
      live = false;
    };
  }, [policy, t.fixedCircuit, escrow]);

  useEffect(() => {
    if (circuit.s !== 'missing' || !policy || !wallet) return setQuote(null);
    let live = true;
    quoteTapeOut(TAPEOUT_PROCESSOR, policy, wallet.address).then((q) => live && setQuote(q), () => live && setQuote(null));
    return () => {
      live = false;
    };
  }, [circuit.s, policy, wallet]);

  // ---------------------------------------------------------------- inputs → contract args
  const roleAddress = (role: Role, name: string): string =>
    role === 'payer' ? (wallet?.address ?? '') : role === 'payee' ? payee : role === 'arbiter' ? arbiter : (customApprovers[name] ?? '');
  const needsArbiter = t.inputs.some((i) => i.kind === 'approval' && i.role === 'arbiter');
  const token = TOKENS[tokenIdx];

  const problems: string[] = [];
  if (!wallet) problems.push('Connect a wallet (you are the payer).');
  if (!isAddress(payee)) problems.push('Enter the payee address.');
  else if (wallet && getAddress(payee) === wallet.address) problems.push('Payee must differ from you.');
  if (needsArbiter && !isAddress(arbiter)) problems.push('Enter the arbiter address.');
  for (const i of t.inputs) {
    if (i.kind === 'approval' && i.role === 'custom' && !isAddress(customApprovers[i.name] ?? '')) problems.push(`Enter the address for “${i.label}”.`);
    if (i.kind === 'after' && !(new Date(times[i.name]).getTime() > Date.now())) problems.push(`“${i.label}” must be in the future.`);
  }
  let amountWei = 0n;
  try {
    amountWei = amount ? parseUnits(amount, token.decimals) : 0n;
  } catch {
    problems.push('Amount is not a number.');
  }
  if (amountWei <= 0n) problems.push('Enter an amount.');
  if (new TextEncoder().encode(title).length > 96) problems.push('Title is too long (96 bytes max).');
  if (analysis?.errors.length) problems.push('Fix the policy errors first.');
  if (circuit.s !== 'ready') problems.push('The policy circuit is not available onchain yet.');

  const contractInputs = () =>
    t.inputs.map((i) =>
      i.kind === 'approval'
        ? { kind: 0, approver: getAddress(roleAddress(i.role, i.name)), at: 0n }
        : { kind: 1, approver: zeroAddress, at: BigInt(Math.floor(new Date(times[i.name]).getTime() / 1000)) },
    );

  async function create() {
    if (!wallet || circuit.s !== 'ready') return;
    const base = { account: wallet.address, chain: wallet.client.chain } as const;
    if (token.address) {
      const allowance = await publicClient.readContract({ address: token.address, abi: erc20Abi, functionName: 'allowance', args: [wallet.address, escrow] });
      if (allowance < amountWei) {
        await confirm(await wallet.client.writeContract({ ...base, address: token.address, abi: erc20Abi, functionName: 'approve', args: [escrow, amountWei] }));
      }
    }
    const receipt = await confirm(
      await wallet.client.writeContract({
        ...base,
        address: escrow,
        abi: escrowAbi,
        functionName: 'createEscrow',
        args: [getAddress(payee), token.address ?? zeroAddress, amountWei, circuit.ref.processor, circuit.ref.id, contractInputs(), title],
        value: token.address ? 0n : amountWei,
      }),
    );
    const [created] = parseEventLogs({ abi: escrowAbi, eventName: 'EscrowCreated', logs: receipt.logs });
    navigate(`/e/${created.args.id}`);
  }

  async function tapeOut() {
    if (!wallet || !policy || !quote) return;
    try {
      const ref = await tapeOutPolicy(wallet, escrow, policy, quote, setStep);
      setCircuit({ s: 'ready', ref, source: 'taped' });
    } finally {
      setStep(null);
    }
  }

  // ---------------------------------------------------------------- render
  return (
    <div className="create">
      <h1>New escrow</h1>
      <p className="lead">Pick the rule that decides who gets paid. It runs as a TapeOut circuit on X Layer, so nobody can change it.</p>

      <section className="templates" aria-label="Policy templates">
        {[...TEMPLATES, CUSTOM_TEMPLATE].map((tp) => (
          <button key={tp.id} className={`template ${tp.id === template.id ? 'selected' : ''}`} onClick={() => pick(tp)} aria-pressed={tp.id === template.id}>
            <strong>{tp.title}</strong>
            <span className="muted small">{tp.audience}</span>
          </button>
        ))}
      </section>

      <div className="grid2">
        <section className="card">
          <h2>{t.title}</h2>
          <p className="muted">{t.summary}</p>

          <label>
            Title <span className="muted small">(shown to everyone involved)</span>
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Landing page, milestone 1" />
          </label>
          <label>
            Payee address
            <input value={payee} onChange={(e) => setPayee(e.target.value.trim())} placeholder="0x…" spellCheck={false} />
          </label>
          {needsArbiter && (
            <label>
              Arbiter address <span className="muted small">(neutral third party for disputes)</span>
              <input value={arbiter} onChange={(e) => setArbiter(e.target.value.trim())} placeholder="0x…" spellCheck={false} />
            </label>
          )}
          {t.inputs.map((i) =>
            i.kind === 'approval' && i.role === 'custom' ? (
              <label key={i.name}>
                {i.label.replace(/ approves$/, '')} address
                <input
                  value={customApprovers[i.name] ?? ''}
                  onChange={(e) => setCustomApprovers({ ...customApprovers, [i.name]: e.target.value.trim() })}
                  placeholder="0x…"
                  spellCheck={false}
                />
              </label>
            ) : i.kind === 'after' ? (
              <label key={i.name}>
                {i.label}
                <input type="datetime-local" value={times[i.name] ?? ''} onChange={(e) => setTimes({ ...times, [i.name]: e.target.value })} />
              </label>
            ) : null,
          )}
          <div className="row">
            <label className="grow">
              Amount
              <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.0" inputMode="decimal" />
            </label>
            <label>
              Token
              <select value={tokenIdx} onChange={(e) => setTokenIdx(Number(e.target.value))}>
                {TOKENS.map((tk, k) => (
                  <option key={tk.symbol} value={k}>
                    {tk.symbol}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {template.id === 'custom' && <CustomEditor value={custom} onChange={(c) => { setCustom(c); setTimes((old) => ({ ...defaultTimes(c.inputs), ...old })); }} />}
        </section>

        <section className="card">
          <h2>Policy circuit</h2>
          <pre className="expr">
            <span className="muted">release = </span>
            {t.release}
            {t.refund ? (
              <>
                {'\n'}
                <span className="muted">refund  = </span>
                {t.refund}
              </>
            ) : null}
          </pre>
          <ol className="inputs-legend">
            {t.inputs.map((i, k) => (
              <li key={i.name}>
                <code>{i.name}</code> {i.label}{' '}
                <span className="muted small">
                  {i.kind === 'after' ? '(time)' : `(${i.role === 'payer' ? 'you' : i.role === 'custom' ? 'signer' : i.role})`} · bit {k}
                </span>
              </li>
            ))}
          </ol>
          {'error' in compiled && <p className="error">{compiled.error}</p>}
          {policy && (
            <p className="muted small">
              {policy.gates.length} NAND gates · {policy.nIn} inputs · {policy.nOut} output{policy.nOut > 1 ? 's' : ''}
            </p>
          )}
          {analysis?.errors.map((e) => (
            <p key={e} className="error">
              {e}
            </p>
          ))}
          {analysis?.notes.map((n) => (
            <p key={n} className="note">
              {n}
            </p>
          ))}
          {analysis?.rows && <TruthTable labels={t.inputs.map((i) => i.name)} rows={analysis.rows} />}

          <div className="circuit-status">
            {circuit.s === 'checking' && <Badge tone="muted">Looking up circuit onchain…</Badge>}
            {circuit.s === 'ready' && (
              <>
                <Badge tone="ok">{circuit.source === 'fixed' ? 'Reusing ecosystem circuit' : circuit.source === 'taped' ? 'Taped out' : 'Already taped out'}</Badge>{' '}
                <span className="small">
                  processor <Addr a={circuit.ref.processor} /> · circuit #{circuit.ref.id.toString()}
                  {circuit.source === 'fixed' && t.fixedCircuit && <> · {t.fixedCircuit.credit}, verified equal to this policy</>}
                </span>
              </>
            )}
            {circuit.s === 'mismatch' && <p className="error">The pinned circuit does not implement this policy.</p>}
            {circuit.s === 'error' && <p className="error">{circuit.message}</p>}
            {circuit.s === 'missing' && (
              <div>
                <Badge tone="warn">Not taped out yet</Badge>
                <p className="small">
                  Taping out {NET.transistors ? `mints ${policy?.gates.length} NAND transistors and ` : ''}stores the circuit onchain once; after that, anyone using
                  this exact policy reuses it for free.
                </p>
                {!wallet ? (
                  <button className="btn secondary" onClick={connect}>
                    Connect wallet to tape out
                  </button>
                ) : quote ? (
                  <>
                    <p className="small">
                      Cost:{' '}
                      {quote.transistorCost && (
                        <>
                          {formatUnits(quote.transistorCost.bemCost, 8)} BEM (you have {formatUnits(quote.transistorCost.bemBalance, 8)}) +{' '}
                        </>
                      )}
                      {formatUnits(quote.okbFee, 18)} OKB fee, on processor <Addr a={quote.processor} />.
                    </p>
                    <ActionButton run={tapeOut} disabled={!canAffordTapeOut(quote) || !!analysis?.errors.length}>
                      {step ? TAPEOUT_STEP_LABEL[step] : 'Tape out policy circuit'}
                    </ActionButton>
                    {!canAffordTapeOut(quote) && (
                      <p className="error small">{quote.transistorCost ? 'You need BEM to mint transistors, plus OKB for the fee.' : 'You need OKB for the fee.'}</p>
                    )}
                  </>
                ) : (
                  <Badge tone="muted">Quoting…</Badge>
                )}
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="card submit">
        {problems.length > 0 && (
          <ul className="problems">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        )}
        {!wallet ? (
          <button className="btn primary" onClick={connect}>
            Connect wallet
          </button>
        ) : (
          <ActionButton run={create} disabled={problems.length > 0}>
            Lock {amount || '0'} {token.symbol} in escrow
          </ActionButton>
        )}
      </section>
    </div>
  );
}

function CustomEditor({ value, onChange }: { value: Template; onChange: (t: Template) => void }) {
  const set = (patch: Partial<Template>) => onChange({ ...value, ...patch });
  const setInput = (k: number, next: InputSpec) => set({ inputs: value.inputs.map((x, j) => (j === k ? next : x)) });
  return (
    <div className="custom">
      <h3>Inputs</h3>
      {value.inputs.map((i, k) => (
        <div className="row custom-input" key={k}>
          <input aria-label="name" value={i.name} onChange={(e) => setInput(k, { ...i, name: e.target.value })} className="mono narrow" />
          <input aria-label="label" value={i.label} onChange={(e) => setInput(k, { ...i, label: e.target.value })} className="grow" />
          <select
            aria-label="kind"
            value={i.kind === 'after' ? 'after' : i.role}
            onChange={(e) =>
              setInput(
                k,
                e.target.value === 'after'
                  ? { name: i.name, label: i.label, kind: 'after', defaultDays: 7 }
                  : { name: i.name, label: i.label, kind: 'approval', role: e.target.value as Role },
              )
            }
          >
            <option value="payer">payer approves</option>
            <option value="payee">payee approves</option>
            <option value="arbiter">arbiter approves</option>
            <option value="custom">other signer</option>
            <option value="after">time passes</option>
          </select>
          <button className="link" onClick={() => set({ inputs: value.inputs.filter((_, j) => j !== k) })} aria-label={`remove ${i.name}`}>
            ✕
          </button>
        </div>
      ))}
      {value.inputs.length < 32 && (
        <button
          className="link"
          onClick={() => set({ inputs: [...value.inputs, { name: `in${value.inputs.length}`, label: 'New signal', kind: 'approval', role: 'payer' }] })}
        >
          + add input
        </button>
      )}
      <label>
        Release when
        <input className="mono" value={value.release} onChange={(e) => set({ release: e.target.value })} spellCheck={false} />
      </label>
      <label>
        Refund when <span className="muted small">(optional)</span>
        <input className="mono" value={value.refund ?? ''} onChange={(e) => set({ refund: e.target.value })} spellCheck={false} />
      </label>
      <p className="muted small">
        Operators: <code>&amp;</code> <code>|</code> <code>^</code> <code>!</code> <code>( )</code> <code>atleast(k, a, b, …)</code>. Release wins if both fire.
      </p>
    </div>
  );
}
