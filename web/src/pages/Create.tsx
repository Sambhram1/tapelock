import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { formatUnits, getAddress, isAddress, parseEventLogs, parseUnits, zeroAddress, type Address } from 'viem';
import { EXPLORER, NET, TAPEOUT_PROCESSOR, TOKENS } from '../config';
import { escrowAbi } from '../lib/abi/escrow.generated';
import { erc20Abi } from '../lib/abi/tapeout';
import { compilePolicy, type CompiledPolicy } from '../lib/circuit';
import { describeRule } from '../lib/describe';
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
import { Rule } from '../components/Rule';
import { TruthTable } from '../components/TruthTable';
import { ActionButton, Addr, Icon, relativeTime, short } from '../components/ui';
import { navigate } from '../router';

type CircuitState =
  | { s: 'idle' }
  | { s: 'checking' }
  | { s: 'ready'; ref: CircuitRef; source: 'registry' | 'fixed' | 'taped' }
  | { s: 'missing' }
  | { s: 'mismatch' }
  | { s: 'error'; message: string };

const ALL_KINDS = [...TEMPLATES, CUSTOM_TEMPLATE];
const MAX_TITLE_BYTES = 96;

function toLocalInput(d: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultTimes(inputs: InputSpec[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const i of inputs) if (i.kind === 'after') out[i.name] = toLocalInput(new Date(Date.now() + i.defaultDays * 86400_000));
  return out;
}

function Field({ label, hint, error, children }: { label: ReactNode; hint?: ReactNode; error?: string | null; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {error ? <span className="field-error">{error}</span> : hint ? <span className="field-hint">{hint}</span> : null}
    </label>
  );
}

/** Shown only once something was typed, so an empty form isn't covered in red. */
function addressError(value: string, self?: Address): string | null {
  if (!value) return null;
  if (!isAddress(value)) return 'That doesn’t look like a wallet address (0x followed by 40 characters).';
  if (self && getAddress(value) === self) return 'This is your own address.';
  return null;
}

export function Create({ escrow, initialTemplate }: { escrow: Address; initialTemplate?: string }) {
  const { wallet, connect } = useWallet();
  const start = ALL_KINDS.find((k) => k.id === initialTemplate) ?? TEMPLATES[0];
  const [template, setTemplate] = useState<Template>(start);
  const [custom, setCustom] = useState<Template>(CUSTOM_TEMPLATE);
  const t = template.id === 'custom' ? custom : template;
  const { payer: payerName, payee: payeeName } = t.parties;

  const [title, setTitle] = useState('');
  const [payee, setPayee] = useState('');
  const [arbiter, setArbiter] = useState('');
  const [customApprovers, setCustomApprovers] = useState<Record<string, string>>({});
  const [times, setTimes] = useState<Record<string, string>>(() => defaultTimes(start.inputs));
  const [tokenIdx, setTokenIdx] = useState(0);
  const [amount, setAmount] = useState('');
  const [circuit, setCircuit] = useState<CircuitState>({ s: 'idle' });
  const [quote, setQuote] = useState<TapeOutQuote | null>(null);
  const [step, setStep] = useState<TapeOutStep | null>(null);
  const [feeBps, setFeeBps] = useState<number | null>(null);

  const pick = (next: Template) => {
    setTemplate(next);
    setTimes(defaultTimes(next.id === 'custom' ? custom.inputs : next.inputs));
  };

  useEffect(() => {
    publicClient.readContract({ address: escrow, abi: escrowAbi, functionName: 'feeBps' }).then(
      (v) => setFeeBps(Number(v)),
      () => setFeeBps(null),
    );
  }, [escrow]);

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
  const releaseRule = useMemo(() => describeRule(t.release), [t.release]);
  const refundRule = useMemo(() => describeRule(t.refund), [t.refund]);

  // Which onchain circuit implements this policy: a pinned ecosystem circuit, the registry, or none yet.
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

  let amountWei = 0n;
  let amountError: string | null = null;
  try {
    amountWei = amount ? parseUnits(amount, token.decimals) : 0n;
  } catch {
    amountError = 'Enter a number, like 25 or 0.5.';
  }
  const titleTooLong = new TextEncoder().encode(title).length > MAX_TITLE_BYTES;

  // The first unmet requirement is shown under the button; field-level errors show inline.
  const problems: string[] = [];
  if (!isAddress(payee)) problems.push(`Add the ${payeeName.toLowerCase()}’s wallet address.`);
  else if (wallet && getAddress(payee) === wallet.address) problems.push(`The ${payeeName.toLowerCase()} can’t be you.`);
  if (needsArbiter && !isAddress(arbiter)) problems.push('Add the arbiter’s wallet address.');
  for (const i of t.inputs) {
    if (i.kind === 'approval' && i.role === 'custom' && !isAddress(customApprovers[i.name] ?? '')) problems.push(`Add the address for “${i.label}”.`);
    if (i.kind === 'after' && !(new Date(times[i.name]).getTime() > Date.now())) problems.push(`“${i.label}” must be in the future.`);
  }
  if (amountError || amountWei <= 0n) problems.push('Enter how much to lock.');
  if (titleTooLong) problems.push('Shorten the description.');
  if (analysis?.errors.length) problems.push('Fix the rule first.');
  if (circuit.s === 'missing') problems.push('Put the rule onchain first (one-time).');
  else if (circuit.s === 'checking') problems.push('Checking the rule onchain…');
  else if (circuit.s !== 'ready') problems.push('The rule isn’t available onchain.');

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

  const who = (i: InputSpec): string =>
    i.kind === 'after'
      ? times[i.name] && new Date(times[i.name]).getTime() > 0
        ? `${new Date(times[i.name]).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })} (${relativeTime(new Date(times[i.name]).getTime() / 1000)})`
        : 'pick a date'
      : i.role === 'payer'
        ? 'you sign'
        : i.role === 'payee'
          ? `${payeeName.toLowerCase()} signs`
          : i.role === 'arbiter'
            ? 'arbiter signs'
            : isAddress(customApprovers[i.name] ?? '')
              ? `${short(customApprovers[i.name])} signs`
              : 'signer';
  const detailFor = (name: string) => {
    const i = t.inputs.find((x) => x.name === name);
    return i ? who(i) : null;
  };

  const amountNum = Number(amount) || 0;
  const payout = feeBps === null ? null : amountNum * (1 - feeBps / 10_000);

  // ---------------------------------------------------------------- render
  return (
    <div className="create">
      <div className="page-head">
        <p className="eyebrow">New escrow</p>
        <h1>Lock a payment behind a rule</h1>
        <p>You pay into the escrow now. The money leaves it only when the rule below says so, either to the other side or back to you.</p>
      </div>

      <div className="create-grid">
        <div>
          <section className="card step" aria-labelledby="s1">
            <div className="step-title">
              <span className="step-num">01</span>
              <h2 id="s1">What kind of deal is it?</h2>
            </div>
            <div className="kinds">
              {ALL_KINDS.map((k) => (
                <button key={k.id} type="button" className="kind" onClick={() => pick(k)} aria-pressed={k.id === template.id}>
                  <strong>{k.title}</strong>
                  <span>{k.audience}</span>
                </button>
              ))}
            </div>
          </section>

          <section className="card step" aria-labelledby="s2">
            <div className="step-title">
              <span className="step-num">02</span>
              <h2 id="s2">Who, and how much</h2>
            </div>
            <Field label="What’s it for?" hint="Both sides see this." error={titleTooLong ? 'Too long. Keep it under about 90 characters.' : null}>
              <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Landing page redesign, milestone 1" />
            </Field>
            <Field label={`${payeeName}’s wallet address`} hint={`Where the money goes when the ${payeeName.toLowerCase()} is paid.`} error={addressError(payee, wallet?.address)}>
              <input
                className="mono"
                value={payee}
                onChange={(e) => setPayee(e.target.value.trim())}
                placeholder="0x…"
                spellCheck={false}
                autoComplete="off"
                aria-invalid={!!addressError(payee, wallet?.address)}
              />
            </Field>
            {needsArbiter && (
              <Field label="Arbiter’s wallet address" hint="A neutral person you both trust. They only act if there’s a disagreement." error={addressError(arbiter)}>
                <input
                  className="mono"
                  value={arbiter}
                  onChange={(e) => setArbiter(e.target.value.trim())}
                  placeholder="0x…"
                  spellCheck={false}
                  autoComplete="off"
                  aria-invalid={!!addressError(arbiter)}
                />
              </Field>
            )}
            {t.inputs.map((i) =>
              i.kind === 'approval' && i.role === 'custom' ? (
                <Field key={i.name} label={`${i.label.replace(/ approves$/, '')}’s wallet address`} error={addressError(customApprovers[i.name] ?? '')}>
                  <input
                    className="mono"
                    value={customApprovers[i.name] ?? ''}
                    onChange={(e) => setCustomApprovers({ ...customApprovers, [i.name]: e.target.value.trim() })}
                    placeholder="0x…"
                    spellCheck={false}
                    autoComplete="off"
                    aria-invalid={!!addressError(customApprovers[i.name] ?? '')}
                  />
                </Field>
              ) : null,
            )}
            {t.inputs.some((i) => i.kind === 'after') && (
              <div className="cols2">
                {t.inputs.map((i) =>
                  i.kind === 'after' ? (
                    <Field
                      key={i.name}
                      label={i.label}
                      error={times[i.name] && !(new Date(times[i.name]).getTime() > Date.now()) ? 'Pick a time in the future.' : null}
                      hint={times[i.name] ? relativeTime(new Date(times[i.name]).getTime() / 1000) : undefined}
                    >
                      <input type="datetime-local" value={times[i.name] ?? ''} onChange={(e) => setTimes({ ...times, [i.name]: e.target.value })} />
                    </Field>
                  ) : null,
                )}
              </div>
            )}
            <Field label="Amount to lock" error={amountError}>
              <div className="amount-input">
                <input value={amount} onChange={(e) => setAmount(e.target.value.replace(',', '.'))} placeholder="0.00" inputMode="decimal" aria-label="Amount" />
                <div className="seg" role="group" aria-label="Token">
                  {TOKENS.map((tk, k) => (
                    <button key={tk.symbol} type="button" aria-pressed={k === tokenIdx} onClick={() => setTokenIdx(k)}>
                      {tk.symbol}
                    </button>
                  ))}
                </div>
              </div>
            </Field>
          </section>

          <section className="card step" aria-labelledby="s3">
            <div className="step-title">
              <span className="step-num">03</span>
              <h2 id="s3">The rule</h2>
            </div>
            {template.id === 'custom' && <CustomEditor value={custom} onChange={(c) => { setCustom(c); setTimes((old) => ({ ...defaultTimes(c.inputs), ...old })); }} />}
            {'error' in compiled && <p className="notice bad">{compiled.error}</p>}
            {releaseRule && <Rule verb={`Pays the ${payeeName.toLowerCase()}`} tone="release" condition={releaseRule} inputs={t.inputs} detail={detailFor} />}
            {refundRule ? (
              <Rule verb={`Refunds the ${payerName.toLowerCase()}`} tone="refund" condition={refundRule} inputs={t.inputs} detail={detailFor} />
            ) : (
              <p className="muted small">
                No automatic refund. The {payeeName.toLowerCase()} can always send the money back, and you can always release it early.
              </p>
            )}
            {refundRule && <p className="muted small">If both happen, paying the {payeeName.toLowerCase()} wins.</p>}
            {analysis?.errors.map((e) => (
              <p key={e} className="notice bad">
                {e}
              </p>
            ))}

            <details className="more">
              <summary>
                <Icon name="chip" /> Under the hood: the TapeOut circuit
              </summary>
              <div className="more-body">
                <p className="small muted">
                  The rule is compiled to NAND gates and stored as a TapeOut circuit on X Layer. The escrow pins the circuit’s exact bytes, and
                  settlement runs it onchain, so the rule can’t be changed after you lock the money.
                </p>
                <pre className="code">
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
                {policy && (
                  <div className="specs">
                    <span>{policy.gates.length} NAND gates</span>
                    <span>{policy.nIn} inputs</span>
                    <span>
                      {policy.nOut} output{policy.nOut > 1 ? 's' : ''}
                    </span>
                    {circuit.s === 'ready' && (
                      <span>
                        circuit #{circuit.ref.id.toString()} on <Addr a={circuit.ref.processor} />
                      </span>
                    )}
                  </div>
                )}
                {circuit.s === 'ready' && circuit.source === 'fixed' && t.fixedCircuit && (
                  <p className="small">Reuses {t.fixedCircuit.credit}. Checked to behave exactly like this rule.</p>
                )}
                {analysis?.notes.map((n) => (
                  <p key={n} className="small muted">
                    {n}
                  </p>
                ))}
                {analysis?.rows && <TruthTable labels={t.inputs.map((i) => i.name)} rows={analysis.rows} />}
              </div>
            </details>
          </section>
        </div>

        <aside className="card summary" aria-label="Summary">
          <div className="summary-block">
            <p className="eyebrow">You lock</p>
            <div className={`summary-amount${amountNum > 0 ? '' : ' placeholder'}`}>
              {amountNum > 0 ? amountNum.toLocaleString(undefined, { maximumFractionDigits: 6 }) : '0.00'} {token.symbol}
            </div>
            <div className="flow">
              <span>{wallet ? short(wallet.address) : 'You'}</span>
              <Icon name="arrow" />
              <span>escrow</span>
              <Icon name="arrow" />
              <span>{isAddress(payee) ? short(payee) : payeeName}</span>
            </div>
          </div>
          <div className="summary-block">
            <dl className="kv">
              <dt>Deal</dt>
              <dd>{t.title}</dd>
              <dt>{payeeName} receives</dt>
              <dd className="mono">
                {payout === null || amountNum <= 0 ? '–' : `${payout.toLocaleString(undefined, { maximumFractionDigits: 6 })} ${token.symbol}`}
              </dd>
              <dt>Fee</dt>
              <dd>{feeBps === null ? '–' : `${feeBps / 100}% on payout, free on refund`}</dd>
              <dt>Network</dt>
              <dd>{NET.label}</dd>
            </dl>
          </div>
          <div className="summary-block">
            <CircuitStatus circuit={circuit} quote={quote} wallet={!!wallet} connect={connect} step={step} tapeOut={tapeOut} blocked={!!analysis?.errors.length} />
          </div>
          <div className="summary-block">
            {!wallet ? (
              <button className="btn primary big" style={{ width: '100%' }} onClick={connect}>
                Connect wallet to continue
              </button>
            ) : (
              <ActionButton run={create} disabled={problems.length > 0} block>
                <Icon name="lock" /> Lock {amountNum > 0 ? `${amountNum.toLocaleString(undefined, { maximumFractionDigits: 6 })} ` : ''}
                {token.symbol}
              </ActionButton>
            )}
            {wallet && problems.length > 0 && <p className="hint">{problems[0]}</p>}
            {wallet && problems.length === 0 && <p className="hint muted">Your wallet will ask you to confirm{token.address ? ' twice (allow, then lock)' : ''}.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}

function CircuitStatus({
  circuit,
  quote,
  wallet,
  connect,
  step,
  tapeOut,
  blocked,
}: {
  circuit: CircuitState;
  quote: TapeOutQuote | null;
  wallet: boolean;
  connect: () => void;
  step: TapeOutStep | null;
  tapeOut: () => Promise<void>;
  blocked: boolean;
}) {
  if (circuit.s === 'idle') return <p className="small muted">Write a rule to continue.</p>;
  if (circuit.s === 'checking')
    return (
      <div className="circuit-line muted">
        <span className="spinner" aria-hidden /> Checking the rule onchain…
      </div>
    );
  if (circuit.s === 'error') return <p className="notice bad">Couldn’t check the rule onchain: {circuit.message}</p>;
  if (circuit.s === 'mismatch') return <p className="notice bad">The pinned circuit doesn’t match this rule. Pick another deal type.</p>;
  if (circuit.s === 'ready')
    return (
      <div className="circuit-line">
        <Icon name="chip" />
        <span>
          <strong>Rule is onchain.</strong>{' '}
          <span className="muted">
            Circuit{' '}
            <a href={`${EXPLORER}/address/${circuit.ref.processor}`} target="_blank" rel="noreferrer">
              #{circuit.ref.id.toString()}
            </a>
            {circuit.source === 'fixed' ? ', a community circuit' : circuit.source === 'taped' ? ', just put onchain by you' : ''}.
          </span>
        </span>
      </div>
    );
  // missing: first use of this exact rule
  return (
    <div>
      <div className="circuit-line" style={{ marginBottom: '0.7rem' }}>
        <Icon name="chip" />
        <span>
          <strong>New rule.</strong>{' '}
          <span className="muted">
            It needs to be put onchain once. After that, anyone using the same rule reuses it for free.
          </span>
        </span>
      </div>
      {!wallet ? (
        <button className="btn secondary" onClick={connect}>
          Connect wallet to see the cost
        </button>
      ) : !quote ? (
        <div className="circuit-line muted">
          <span className="spinner" aria-hidden /> Working out the cost…
        </div>
      ) : (
        <>
          <p className="small">
            One-time cost:{' '}
            {quote.transistorCost && <strong className="mono">{formatUnits(quote.transistorCost.bemCost, 8)} BEM</strong>}
            {quote.transistorCost && ' + '}
            <strong className="mono">{formatUnits(quote.okbFee, 18)} OKB</strong>
          </p>
          <ActionButton run={tapeOut} kind="secondary" disabled={!canAffordTapeOut(quote) || blocked} pendingLabel={step ? TAPEOUT_STEP_LABEL[step] : undefined} block>
            Put rule onchain
          </ActionButton>
          {!canAffordTapeOut(quote) && (
            <p className="field-error">
              {quote.transistorCost
                ? `You have ${formatUnits(quote.transistorCost.bemBalance, 8)} BEM and ${formatUnits(quote.okbBalance, 18).slice(0, 8)} OKB, which isn’t enough.`
                : 'You need a little more OKB for the fee.'}
            </p>
          )}
        </>
      )}
    </div>
  );
}

function CustomEditor({ value, onChange }: { value: Template; onChange: (t: Template) => void }) {
  const set = (patch: Partial<Template>) => onChange({ ...value, ...patch });
  const setInput = (k: number, next: InputSpec) => set({ inputs: value.inputs.map((x, j) => (j === k ? next : x)) });
  return (
    <div className="custom" style={{ marginBottom: '1.2rem' }}>
      <p className="small muted">
        List the things that can happen, give each a short code name, then write when the money moves using those names with{' '}
        <code>and</code>, <code>or</code>, <code>not</code> and <code>atleast(2, a, b, c)</code>.
      </p>
      <div className="custom-inputs">
        {value.inputs.map((i, k) => (
          <div className="custom-input" key={k}>
            <input aria-label="Code name" value={i.name} onChange={(e) => setInput(k, { ...i, name: e.target.value })} className="mono" />
            <input aria-label="What happens" value={i.label} onChange={(e) => setInput(k, { ...i, label: e.target.value })} />
            <select
              aria-label="How it happens"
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
              <option value="payer">you sign</option>
              <option value="payee">payee signs</option>
              <option value="arbiter">arbiter signs</option>
              <option value="custom">someone else signs</option>
              <option value="after">a date passes</option>
            </select>
            <button type="button" className="icon-btn" onClick={() => set({ inputs: value.inputs.filter((_, j) => j !== k) })} aria-label={`Remove ${i.name}`}>
              ×
            </button>
          </div>
        ))}
      </div>
      {value.inputs.length < 32 && (
        <button
          type="button"
          className="link"
          onClick={() => set({ inputs: [...value.inputs, { name: `event${value.inputs.length + 1}`, label: 'Something happens', kind: 'approval', role: 'payer' }] })}
        >
          + Add something that can happen
        </button>
      )}
      <div style={{ marginTop: '1rem' }}>
        <Field label="Pay the payee when">
          <input className="mono" value={value.release} onChange={(e) => set({ release: e.target.value })} spellCheck={false} />
        </Field>
        <Field label="Refund you when" hint="Optional.">
          <input className="mono" value={value.refund ?? ''} onChange={(e) => set({ refund: e.target.value })} spellCheck={false} />
        </Field>
      </div>
    </div>
  );
}
