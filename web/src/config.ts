import { defineChain, getAddress, isAddress, type Address } from 'viem';
import { xLayer, xLayerTestnet } from 'viem/chains';

// `import.meta.env` is undefined when this module is loaded by Node scripts (tsx); defaults apply there.
const env: Partial<ImportMetaEnv> & { DEV?: boolean; MODE?: string } = import.meta.env ?? {};

function address(name: string, value: string | undefined): Address | undefined {
  if (!value) return undefined;
  if (!isAddress(value)) throw new Error(`${name} is not an address: ${value}`);
  return getAddress(value);
}

function required(name: string, value: string | undefined): Address {
  const a = address(name, value);
  if (!a) throw new Error(`${name} must be set for this network (see web/.env.example)`);
  return a;
}

/** `processor:id`, e.g. 0xabc…:65 */
function circuitRef(name: string, value: string | undefined) {
  if (!value) return undefined;
  const [p, id] = value.split(':');
  if (!id || !/^\d+$/.test(id)) throw new Error(`${name} must look like <processor>:<id>`);
  return { processor: required(name, p), id: BigInt(id) };
}

export type NetworkName = 'mainnet' | 'testnet';
export const NETWORK: NetworkName = env.VITE_NETWORK === 'testnet' ? 'testnet' : 'mainnet';
export const IS_TESTNET = NETWORK === 'testnet';

export type TokenInfo = { address: Address | null; symbol: string; decimals: number };

type NetworkConfig = {
  baseChain: typeof xLayer | typeof xLayerTestnet;
  label: string;
  rpc: string;
  explorer: string;
  /** Registry the escrow checks processors against (`isCPU`). */
  factory: Address;
  /** Processor new policy circuits are taped out on. */
  tapeoutProcessor: Address;
  /** Pre-existing majority circuit reused by the committee template. */
  committeeCircuit: { processor: Address; id: bigint; credit: string };
  /** Mainnet charges BEM-priced transistors per gate; the testnet stand-in does not. */
  transistors: boolean;
  tokens: TokenInfo[];
};

const MAINNET_FAB_GENESIS = getAddress('0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6');

function networkConfig(): NetworkConfig {
  if (NETWORK === 'testnet') {
    const committee = circuitRef('VITE_COMMITTEE_CIRCUIT', env.VITE_COMMITTEE_CIRCUIT);
    const factory = address('VITE_TAPEOUT_FACTORY', env.VITE_TAPEOUT_FACTORY);
    const processor = address('VITE_TAPEOUT_PROCESSOR', env.VITE_TAPEOUT_PROCESSOR);
    // Node scripts and unit tests import this module without a deployment (no Vite MODE); the app must not.
    if (env.MODE && (!committee || !factory || !processor)) {
      throw new Error('Testnet build needs VITE_TAPEOUT_FACTORY, VITE_TAPEOUT_PROCESSOR and VITE_COMMITTEE_CIRCUIT (see web/.env.testnet)');
    }
    const placeholder = getAddress('0x0000000000000000000000000000000000000001');
    return {
      baseChain: xLayerTestnet,
      label: 'X Layer testnet',
      rpc: env.VITE_RPC_URL || 'https://testrpc.xlayer.tech',
      explorer: 'https://www.oklink.com/xlayer-test',
      factory: factory ?? placeholder,
      tapeoutProcessor: processor ?? placeholder,
      committeeCircuit: {
        ...(committee ?? { processor: placeholder, id: 0n }),
        credit: 'majority circuit with the same netlist as FAB-Genisis #65 (testnet stand-in processor)',
      },
      transistors: false,
      tokens: [{ address: null, symbol: 'OKB', decimals: 18 }],
    };
  }
  return {
    baseChain: xLayer,
    label: 'X Layer',
    rpc: env.VITE_RPC_URL || 'https://rpc.xlayer.tech',
    explorer: 'https://www.oklink.com/xlayer',
    factory: getAddress('0x1f09DAeFA827f02CBb40967cc91b259763760761'),
    // "Stamp": open processor with free transistor price, until TapeLock's own processor is configured.
    tapeoutProcessor: address('VITE_TAPEOUT_PROCESSOR', env.VITE_TAPEOUT_PROCESSOR) ?? getAddress('0xCc42b53B967F341534F285010F4ffF67107B958a'),
    committeeCircuit: { processor: MAINNET_FAB_GENESIS, id: 65n, credit: 'FAB-Genisis circuit #65 (community majority gate)' },
    transistors: true,
    tokens: [
      { address: null, symbol: 'OKB', decimals: 18 },
      { address: getAddress('0x779Ded0c9e1022225f8E0630b35a9b54bE713736'), symbol: 'USD₮0', decimals: 6 },
    ],
  };
}

export const NET = networkConfig();
export const RPC_URL = NET.rpc;
export const EXPLORER = NET.explorer;
export const TOKENS = NET.tokens;
export const TAPEOUT_PROCESSOR = NET.tapeoutProcessor;
export const TAPEOUT = { factory: NET.factory } as const;

export const chain = defineChain({ ...NET.baseChain, name: NET.label, rpcUrls: { default: { http: [RPC_URL] } } });

/** TapeLockEscrow deployment. Unset until deployed (the app then offers the setup page). */
export const ESCROW_ADDRESS = address('VITE_ESCROW_ADDRESS', env.VITE_ESCROW_ADDRESS);

/** Dev-only signer for automated end-to-end tests against a local fork. Never set in production builds. */
export const DEV_PRIVATE_KEY = env.DEV ? (env.VITE_DEV_PRIVATE_KEY as `0x${string}` | undefined) : undefined;
