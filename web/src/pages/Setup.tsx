import { useEffect, useMemo, useState } from 'react';
import type { Address } from 'viem';
import { NET, TAPEOUT, TAPEOUT_PROCESSOR } from '../config';
import { escrowAbi, escrowBytecode } from '../lib/abi/escrow.generated';
import { erc20Abi, factoryAbi, processorAbi } from '../lib/abi/tapeout';
import { compilePolicy } from '../lib/circuit';
import { findRegisteredCircuit, quoteTapeOut, tapeOutPolicy, TAPEOUT_STEP_LABEL, type CircuitRef, type TapeOutStep } from '../lib/policy';
import { TEMPLATES } from '../lib/templates';
import { confirm, publicClient, useWallet } from '../lib/wallet';
import { ActionButton, Addr, Badge } from '../components/ui';

export const ESCROW_OVERRIDE_KEY = 'tapelock.escrow';

/** Operator page: deploy the escrow contract and pre-tape the template circuits so users never need BEM. */
export function Setup({ escrow }: { escrow: Address | undefined }) {
  const { wallet, connect } = useWallet();
  const [feeBps, setFeeBps] = useState('50');
  const [deployed, setDeployed] = useState<Address | null>(null);
  const [processor, setProcessor] = useState<Address | null>(null);

  if (!wallet)
    return (
      <div className="card">
        <h1>Setup</h1>
        <button className="btn primary" onClick={connect}>
          Connect the operator wallet
        </button>
      </div>
    );
  const base = { account: wallet.address, chain: wallet.client.chain } as const;

  async function deploy() {
    const hash = await wallet!.client.deployContract({
      ...base,
      abi: escrowAbi,
      bytecode: escrowBytecode,
      args: [TAPEOUT.factory, wallet!.address, Number(feeBps), wallet!.address],
    });
    const receipt = await confirm(hash);
    if (!receipt.contractAddress) throw new Error('No contract address in receipt');
    localStorage.setItem(ESCROW_OVERRIDE_KEY, receipt.contractAddress);
    setDeployed(receipt.contractAddress);
  }

  async function createProcessor() {
    const fee = await publicClient.readContract({ address: TAPEOUT.factory, abi: factoryAbi, functionName: 'deployFee' });
    const bem = await publicClient.readContract({ address: TAPEOUT.factory, abi: factoryAbi, functionName: 'bem' });
    await confirm(await wallet!.client.writeContract({ ...base, address: bem, abi: erc20Abi, functionName: 'approve', args: [TAPEOUT.factory, fee] }));
    const index = await publicClient.readContract({ address: TAPEOUT.factory, abi: factoryAbi, functionName: 'cpuCount' });
    await confirm(
      await wallet!.client.writeContract({
        ...base,
        address: TAPEOUT.factory,
        abi: factoryAbi,
        functionName: 'createCPU',
        args: ['TapeLock', 'TLOCK', 'Escrow policy circuits for TapeLock', 1_000_000n, 0n],
      }),
    );
    // Another processor may have been created concurrently, so find ours by name among the new entries.
    const count = await publicClient.readContract({ address: TAPEOUT.factory, abi: factoryAbi, functionName: 'cpuCount' });
    for (let i = index; i < count; i++) {
      const addr = await publicClient.readContract({ address: TAPEOUT.factory, abi: factoryAbi, functionName: 'cpuAt', args: [i] });
      const name = await publicClient.readContract({ address: addr, abi: processorAbi, functionName: 'name' });
      if (name === 'TapeLock') return setProcessor(addr);
    }
    throw new Error('Processor created, but it was not found in the factory index');
  }

  return (
    <div className="setup">
      <h1>Operator setup</h1>
      <section className="card">
        <h2>1. Escrow contract</h2>
        {escrow ? (
          <p>
            Active: <Addr a={escrow} /> <Badge tone="ok">configured</Badge>
          </p>
        ) : (
          <p className="muted">No escrow configured for this build.</p>
        )}
        <div className="row">
          <label>
            Protocol fee (bps, max 100)
            <input value={feeBps} onChange={(e) => setFeeBps(e.target.value)} inputMode="numeric" />
          </label>
          <ActionButton run={deploy} kind={escrow ? 'secondary' : 'primary'}>
            Deploy TapeLockEscrow
          </ActionButton>
        </div>
        {deployed && (
          <p className="note">
            Deployed at <code>{deployed}</code>. This browser now uses it; set <code>VITE_ESCROW_ADDRESS={deployed}</code> before building
            for DeWEB. <button className="link" onClick={() => location.reload()}>Reload</button>
          </p>
        )}
      </section>

      {NET.transistors && (
      <section className="card">
        <h2>2. Own processor (optional)</h2>
        <p className="muted small">
          Creates a “TapeLock” processor through the TapeOut factory (deploy fee paid in BEM). Until then new circuits are taped out on{' '}
          <Addr a={TAPEOUT_PROCESSOR} />.
        </p>
        <ActionButton kind="secondary" run={createProcessor}>
          Create TapeLock processor
        </ActionButton>
        {processor && (
          <p className="note">
            Processor <code>{processor}</code>. Set <code>VITE_TAPEOUT_PROCESSOR={processor}</code> and rebuild.
          </p>
        )}
      </section>
      )}

      {escrow && (
        <section className="card">
          <h2>{NET.transistors ? 3 : 2}. Template circuits</h2>
          <p className="muted small">Tape out each template once so users can create escrows from it without holding BEM.</p>
          {TEMPLATES.filter((t) => !t.fixedCircuit).map((t) => (
            <TemplateRow key={t.id} escrow={escrow} templateId={t.id} />
          ))}
        </section>
      )}
    </div>
  );
}

function TemplateRow({ escrow, templateId }: { escrow: Address; templateId: string }) {
  const { wallet } = useWallet();
  const t = TEMPLATES.find((x) => x.id === templateId)!;
  const policy = useMemo(() => compilePolicy({ inputs: t.inputs.map((i) => i.name), release: t.release, refund: t.refund }), [t]);
  const [ref, setRef] = useState<CircuitRef | null | undefined>(undefined);
  const [step, setStep] = useState<TapeOutStep | null>(null);

  useEffect(() => {
    findRegisteredCircuit(escrow, policy).then(setRef, () => setRef(null));
  }, [escrow, policy]);

  return (
    <div className="template-row">
      <strong>{t.title}</strong> <span className="muted small">{policy.gates.length} gates</span>{' '}
      {ref === undefined ? (
        <Badge tone="muted">checking…</Badge>
      ) : ref ? (
        <>
          <Badge tone="ok">registered</Badge> <Addr a={ref.processor} /> #{ref.id.toString()}
        </>
      ) : (
        <ActionButton
          run={async () => {
            try {
              const quote = await quoteTapeOut(TAPEOUT_PROCESSOR, policy, wallet!.address);
              setRef(await tapeOutPolicy(wallet!, escrow, policy, quote, setStep));
            } finally {
              setStep(null);
            }
          }}
        >
          {step ? TAPEOUT_STEP_LABEL[step] : 'Tape out & register'}
        </ActionButton>
      )}
    </div>
  );
}
