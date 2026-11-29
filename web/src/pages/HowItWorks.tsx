import type { Address } from 'viem';
import { EXPLORER, NET } from '../config';
import { Rule } from '../components/Rule';
import { TruthTable } from '../components/TruthTable';
import { Addr, Badge, Icon } from '../components/ui';
import { compilePolicy, FIRST_INPUT } from '../lib/circuit';
import { describeRule } from '../lib/describe';
import { analyzePolicy } from '../lib/policy';
import { TEMPLATES } from '../lib/templates';

const MILESTONE = TEMPLATES.find((t) => t.id === 'milestone')!;
const DEPOSIT = TEMPLATES.find((t) => t.id === 'deadline-deposit')!;

const compile = (t: (typeof TEMPLATES)[number]) => compilePolicy({ inputs: t.inputs.map((i) => i.name), release: t.release, refund: t.refund });

/** Walkthrough stages: the same milestone escrow, ticked off as things happen. */
const STAGES: { title: string; body: string; state: Record<string, boolean> | null; badge: [tone: 'info' | 'ok' | 'muted', text: string] }[] = [
  {
    title: 'Agree on the rule',
    body: 'The client picks “Milestone with auto-release”, adds the freelancer’s and an arbiter’s wallet addresses, and sets a 7-day review window. Both sides can read the rule before any money moves.',
    state: null,
    badge: ['muted', 'Draft'],
  },
  {
    title: 'Lock the money',
    body: 'The client locks 1,200 USD₮0. It now sits in the escrow contract, not with TapeLock and not with the freelancer. The rule’s circuit is pinned to this escrow and can’t be swapped.',
    state: { accepted: false, disputed: false, reviewOver: false, arbiterPays: false, arbiterRefunds: false },
    badge: ['info', 'In progress'],
  },
  {
    title: 'Things happen',
    body: 'The freelancer delivers. Either the client signs “accepts the work”, or they say nothing and the review window runs out by itself. Each condition ticks off as it happens.',
    state: { accepted: false, disputed: false, reviewOver: true, arbiterPays: false, arbiterRefunds: false },
    badge: ['ok', 'Ready to pay out'],
  },
  {
    title: 'Anyone pays it out',
    body: 'Once the rule is met, anyone can press “Pay out”. The contract runs the circuit one more time and sends 1,194 USD₮0 to the freelancer (0.5% fee). No one has to be trusted to press the right button.',
    state: { accepted: false, disputed: false, reviewOver: true, arbiterPays: false, arbiterRefunds: false },
    badge: ['ok', 'Paid out'],
  },
];

export function HowItWorks({ escrow }: { escrow?: Address }) {
  const release = describeRule(MILESTONE.release)!;
  const refund = describeRule(MILESTONE.refund)!;
  const deposit = compile(DEPOSIT);
  const depositRows = analyzePolicy(deposit, DEPOSIT.inputs.map((i) => i.label)).rows!;
  const signal = (n: number) =>
    n === 0 ? '0' : n === 1 ? '1' : n < FIRST_INPUT + deposit.nIn ? DEPOSIT.inputs[n - FIRST_INPUT].name : `g${n}`;
  const firstGate = FIRST_INPUT + deposit.nIn;
  const outputs = deposit.gates.length - deposit.nOut;

  return (
    <div className="how">
      <div className="page-head">
        <p className="eyebrow">How it works</p>
        <h1>A payment that follows a rule, not a person</h1>
        <p>
          TapeLock is an escrow on X Layer. You lock money with a rule, like “pay when the client accepts, or after 7 days with no
          dispute”. The rule becomes a tiny chip design (a TapeOut circuit), stored onchain. When it’s time to settle, the contract runs
          that circuit, and the circuit alone decides who gets paid.
        </p>
      </div>

      <section className="section first">
        <div className="section-head">
          <h2>One escrow, start to finish</h2>
          <span className="muted small">Example: a freelancer milestone</span>
        </div>
        <ol className="walk">
          {STAGES.map((s, k) => (
            <li key={s.title}>
              <div className="walk-text">
                <span className="step-num">0{k + 1}</span>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </div>
              <div className="walk-visual card">
                <div className="walk-visual-head">
                  <span className="mono">1,200 USD₮0</span>
                  <Badge tone={s.badge[0]}>{s.badge[1]}</Badge>
                </div>
                {k < 3 ? (
                  <>
                    <Rule verb="Pays the freelancer" tone="release" condition={release} inputs={MILESTONE.inputs} state={s.state ?? undefined} />
                    {k === 0 && <Rule verb="Refunds the client" tone="refund" condition={refund} inputs={MILESTONE.inputs} />}
                  </>
                ) : (
                  <div className="paid">
                    <div className="paid-row">
                      <span>Freelancer receives</span>
                      <span className="mono">1,194.00 USD₮0</span>
                    </div>
                    <div className="paid-row muted">
                      <span>Fee (0.5%)</span>
                      <span className="mono">6.00 USD₮0</span>
                    </div>
                    <div className="paid-row muted">
                      <span>Settled by</span>
                      <span>anyone · one transaction</span>
                    </div>
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>What’s a TapeOut circuit?</h2>
        </div>
        <div className="explain">
          <div>
            <p>
              <a href="https://github.com/TapeOutProtocol/TAPs" target="_blank" rel="noreferrer">
                TapeOut
              </a>{' '}
              lets anyone design a logic circuit out of NAND gates and “tape it out” onchain on X Layer, like manufacturing a chip.
              Once taped out, a circuit can’t be edited, and any contract can run it.
            </p>
            <p>
              TapeLock turns your rule into one of these circuits. Its inputs are the things that can happen (a signature, a deadline
              passing). Its outputs are two wires: <strong className="go">pay</strong> and <strong className="back">refund</strong>. The
              escrow records the circuit’s fingerprint when you lock the money and refuses to settle if it ever changes.
            </p>
            <p>
              Here is the full circuit for the <strong>{DEPOSIT.title.toLowerCase()}</strong> rule. It is {deposit.gates.length} NAND
              gates, and this is every input combination with its result:
            </p>
            <TruthTable labels={DEPOSIT.inputs.map((i) => i.name)} rows={depositRows} />
          </div>
          <div className="card">
            <p className="eyebrow">Rule</p>
            <pre className="code">
              <span className="muted">pay    = </span>
              {DEPOSIT.release}
              {'\n'}
              <span className="muted">refund = </span>
              {DEPOSIT.refund}
            </pre>
            <p className="eyebrow">Compiled to NAND gates</p>
            <ol className="gates">
              {deposit.gates.map((g, k) =>
                g.op === 'nand' ? (
                  <li key={k}>
                    <span className="mono">
                      {k >= outputs ? (k - outputs === 0 ? 'pay' : 'refund') : `g${firstGate + k}`} = NAND({signal(g.a)}, {signal(g.b)})
                    </span>
                  </li>
                ) : null,
              )}
            </ol>
            <p className="eyebrow">Stored onchain as</p>
            <code className="hex">{deposit.netlist}</code>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Who can do what</h2>
        </div>
        <div className="roles">
          <div className="card">
            <h3>Payer</h3>
            <ul>
              <li>Locks the money and picks the rule</li>
              <li>Signs their own conditions, and can undo a signature until it’s settled</li>
              <li>Can pay the other side early at any time</li>
            </ul>
          </div>
          <div className="card">
            <h3>Payee</h3>
            <ul>
              <li>Gets paid when the rule says so</li>
              <li>Signs their own conditions (e.g. cancelling an order)</li>
              <li>Can hand the money back at any time</li>
            </ul>
          </div>
          <div className="card">
            <h3>Arbiter or signers</h3>
            <ul>
              <li>Only sign the conditions the rule gives them</li>
              <li>Never hold or touch the money</li>
              <li>Optional: only some deal types use them</li>
            </ul>
          </div>
          <div className="card">
            <h3>Anyone</h3>
            <ul>
              <li>Can press “Pay out” or “Refund” once the rule is met</li>
              <li>Can re-run the circuit in their browser to check the result</li>
              <li>Can’t change who gets paid</li>
            </ul>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>What it costs</h2>
        </div>
        <div className="facts costs">
          <div>
            <strong>0.5% on payout</strong>
            <span>Taken only when money goes to the payee. Capped at 1% in the contract, and fixed for each escrow when it’s created.</span>
          </div>
          <div>
            <strong>Free refunds</strong>
            <span>When money goes back to the payer, there’s no fee. You only pay the network’s gas, a fraction of a cent in OKB.</span>
          </div>
          <div>
            <strong>Ready-made rules are free</strong>
            <span>
              The four deal types are already onchain. A brand-new custom rule is put onchain once (a little BEM + 0.0013 OKB), then it’s
              free for everyone.
            </span>
          </div>
        </div>
      </section>

      <section className="section">
        <div className="section-head">
          <h2>Questions</h2>
        </div>
        <div className="faq">
          <details className="more">
            <summary>What if the other side disappears?</summary>
            <div className="more-body">
              That’s what deadlines are for. In the milestone deal, the freelancer is paid automatically once the review window ends without
              a dispute. In the deadline deposit, the payer gets the money back if delivery isn’t confirmed in time. Nobody has to come back
              and press anything for the rule to be met, and then anyone can settle it.
            </div>
          </details>
          <details className="more">
            <summary>Can TapeLock take or freeze my money?</summary>
            <div className="more-body">
              No. The contract has no function that lets its owner move escrowed funds. The owner can only change the fee for future
              escrows, never above 1%. Your escrow’s fee is fixed when you create it.
            </div>
          </details>
          <details className="more">
            <summary>I signed something by mistake. Can I undo it?</summary>
            <div className="more-body">
              Yes, as long as the escrow hasn’t been settled yet. Use “Undo” next to your signature. Once someone pays it out or refunds it,
              it’s final.
            </div>
          </details>
          <details className="more">
            <summary>What if the circuit is changed after I lock the money?</summary>
            <div className="more-body">
              A taped-out circuit can’t be edited, and the escrow stores the circuit’s fingerprint (its netlist hash). If the circuit ever
              came back different, settlement would refuse to run. You and the other side could still settle it between you with an early
              payment or a refund. One honest caveat: TapeOut’s factory can be upgraded by its operators, which is a trust assumption of the
              underlying protocol.
            </div>
          </details>
          <details className="more">
            <summary>Which tokens can I use?</summary>
            <div className="more-body">
              {NET.tokens.map((t) => t.symbol).join(' and ')} on {NET.label}. You need a little OKB in your wallet for gas either way.
            </div>
          </details>
          <details className="more">
            <summary>Has it been audited?</summary>
            <div className="more-body">
              Not yet. It’s tested (unit, fuzz and live-network fork tests), but it hasn’t had an independent audit. Keep amounts small.
            </div>
          </details>
        </div>
      </section>

      <section className="section">
        <div className="closing">
          <div>
            <h2>Try it with a small amount</h2>
            <p className="muted">
              Everything is public: the escrow contract{escrow ? <> (<Addr a={escrow} />)</> : null}, the circuits and{' '}
              <a href={`${EXPLORER}/address/${NET.committeeCircuit.processor}`} target="_blank" rel="noreferrer">
                the community circuit
              </a>{' '}
              the committee deal reuses.
            </p>
          </div>
          <a className="btn primary big" href="#/new">
            Create an escrow <Icon name="arrow" />
          </a>
        </div>
      </section>
    </div>
  );
}
