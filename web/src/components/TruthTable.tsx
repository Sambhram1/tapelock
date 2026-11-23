import { useState } from 'react';
import type { PolicyRow } from '../lib/policy';
import { Bit } from './ui';

/** Every input combination and its settlement outcome; `current` highlights the live row. */
export function TruthTable({ labels, rows, current }: { labels: string[]; rows: PolicyRow[]; current?: number }) {
  const [showAll, setShowAll] = useState(rows.length <= 16);
  const interesting = rows.map((r, i) => ({ r, i })).filter(({ r, i }) => showAll || r.release || r.refund || i === current);
  return (
    <div className="truth">
      <table>
        <thead>
          <tr>
            {labels.map((l, k) => (
              <th key={k} title={l}>
                <span className="vlabel">{l}</span>
              </th>
            ))}
            <th>Outcome</th>
          </tr>
        </thead>
        <tbody>
          {interesting.map(({ r, i }) => (
            <tr key={i} className={i === current ? 'current' : undefined}>
              {r.inputs.map((b, k) => (
                <td key={k}>
                  <Bit on={b} />
                </td>
              ))}
              <td className={r.release ? 'out release' : r.refund ? 'out refund' : 'out none'}>
                {r.release ? 'Release' : r.refund ? 'Refund' : 'Wait'}
                {i === current && <span className="now"> ← now</span>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length > 16 && (
        <button className="link" onClick={() => setShowAll(!showAll)}>
          {showAll ? 'Show only paying combinations' : `Show all ${rows.length} combinations`}
        </button>
      )}
    </div>
  );
}
