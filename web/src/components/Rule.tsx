import type { ReactNode } from 'react';
import { holds, type Condition } from '../lib/describe';
import type { InputSpec } from '../lib/templates';
import { Icon } from './ui';

type InputLike = Pick<InputSpec, 'name' | 'label' | 'not' | 'kind'>;

type Props = {
  /** "Pays the freelancer" / "Refunds the client" */
  verb: string;
  tone: 'release' | 'refund';
  condition: Condition;
  inputs: InputLike[];
  /** Live input values; when given, each condition shows whether it currently holds. */
  state?: Record<string, boolean>;
  /** Extra line under an input, e.g. who signs it or when it flips. */
  detail?: (name: string) => ReactNode;
};

/** A release or refund rule in plain language, optionally ticked off against the live state. */
export function Rule({ verb, tone, condition, inputs, state, detail }: Props) {
  const lines = condition.k === 'any' ? condition.items : [condition];
  const met = state ? holds(condition, state) : undefined;
  return (
    <div className={`rule ${tone}${met ? ' met' : ''}`}>
      <p className="rule-head">
        {verb} when{lines.length > 1 ? <> <em>any one</em> of these happens</> : ''}:
        {met && <span className="rule-met">Satisfied now</span>}
      </p>
      <ul>
        {lines.map((c, k) => (
          <li key={k} className={state && holds(c, state) ? 'met' : ''}>
            <Line c={c} inputs={inputs} state={state} detail={detail} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Line({ c, inputs, state, detail }: { c: Condition; inputs: InputLike[]; state?: Record<string, boolean>; detail?: Props['detail'] }) {
  const parts = c.k === 'all' ? c.items : [c];
  return (
    <span className="rule-line">
      {parts.map((p, k) => (
        <span key={k} className="rule-part">
          {k > 0 && <span className="rule-and">and</span>}
          <Leaf c={p} inputs={inputs} state={state} detail={detail} />
        </span>
      ))}
    </span>
  );
}

function Leaf({ c, inputs, state, detail }: { c: Condition; inputs: InputLike[]; state?: Record<string, boolean>; detail?: Props['detail'] }) {
  if (c.k === 'always' || c.k === 'never') return <span className="cond">{c.k === 'always' ? 'Immediately' : 'Never'}</span>;
  if (c.k === 'atleast') {
    const head = c.n === -1 ? 'Exactly one of' : `At least ${c.n} of`;
    return (
      <span className="cond group">
        <span className="cond-text">{head}:</span>
        <span className="cond-list">
          {c.items.map((x, k) => (
            <Leaf key={k} c={x} inputs={inputs} state={state} detail={detail} />
          ))}
        </span>
      </span>
    );
  }
  if (c.k === 'not' || c.k === 'all' || c.k === 'any') {
    // Nested logic beyond "A and B": keep it readable rather than clever.
    const word = c.k === 'not' ? 'Not' : c.k === 'all' ? 'All of' : 'Any of';
    const items = c.k === 'not' ? [c.item] : c.items;
    return (
      <span className="cond group">
        <span className="cond-text">{word}:</span>
        <span className="cond-list">
          {items.map((x, k) => (
            <Leaf key={k} c={x} inputs={inputs} state={state} detail={detail} />
          ))}
        </span>
      </span>
    );
  }
  if (c.k !== 'input') return null;
  const input = inputs.find((i) => i.name === c.name);
  const label = input?.label ?? c.name;
  const text = !c.negated ? label : (input?.not ?? (input?.kind === 'after' ? `Before: ${label.toLowerCase()}` : `Not: ${label.toLowerCase()}`));
  const on = state ? holds(c, state) : undefined;
  return (
    <span className={`cond${on === true ? ' on' : on === false ? ' off' : ''}`}>
      <span className="cond-icon" aria-hidden>
        {on === undefined ? <Icon name={input?.kind === 'after' ? 'clock' : 'sign'} /> : on ? <Icon name="check" /> : <Icon name="dot" />}
      </span>
      <span className="cond-body">
        <span className="cond-text">{text.charAt(0).toUpperCase() + text.slice(1)}</span>
        {detail && <span className="cond-detail">{detail(c.name)}</span>}
      </span>
      {on !== undefined && <span className="sr-only">{on ? '(done)' : '(not yet)'}</span>}
    </span>
  );
}
