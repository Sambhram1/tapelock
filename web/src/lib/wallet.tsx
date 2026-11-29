import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  custom,
  http,
  numberToHex,
  type Address,
  type EIP1193Provider,
  type Hash,
  type TransactionReceipt,
  type WalletClient,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { chain, DEV_PRIVATE_KEY, EXPLORER, IS_TESTNET, RPC_URL } from '../config';

// Public endpoints only: never hand a local dev RPC to the user's wallet.
const PUBLIC_RPC = [IS_TESTNET ? 'https://testrpc.xlayer.tech' : 'https://rpc.xlayer.tech'];

export const publicClient = createPublicClient({ chain, transport: http(RPC_URL), batch: { multicall: true } });

export type Wallet = { address: Address; client: WalletClient; kind: 'injected' | 'dev' };

/**
 * Account and chain for `writeContract`. Use the client's own account, never the bare address: for the
 * dev key it is a local account that signs in the app, while a bare address makes viem ask the node to
 * sign (`eth_sendTransaction`), which only works for accounts the node has unlocked.
 */
export function writer(wallet: Wallet) {
  if (!wallet.client.account) throw new Error('Wallet has no account');
  return { account: wallet.client.account, chain: wallet.client.chain } as const;
}

type WalletState = {
  wallet: Wallet | null;
  connecting: boolean;
  error: string | null;
  hasInjected: boolean;
  connect: () => Promise<void>;
  disconnect: () => void;
};

const WalletContext = createContext<WalletState | null>(null);

function injectedProvider(): EIP1193Provider | undefined {
  return window.okxwallet ?? window.ethereum;
}

async function ensureChain(provider: EIP1193Provider) {
  const hexId = numberToHex(chain.id);
  const current = await provider.request({ method: 'eth_chainId' });
  if (current === hexId) return;
  try {
    await provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: hexId }] });
  } catch (e) {
    if ((e as { code?: number }).code !== 4902) throw e;
    await provider.request({
      method: 'wallet_addEthereumChain',
      params: [
        {
          chainId: hexId,
          chainName: chain.name,
          nativeCurrency: chain.nativeCurrency,
          rpcUrls: PUBLIC_RPC,
          blockExplorerUrls: [EXPLORER],
        },
      ],
    });
  }
}

export function WalletProvider({ children }: { children: ReactNode }) {
  const [wallet, setWallet] = useState<Wallet | null>(() => {
    if (!DEV_PRIVATE_KEY) return null;
    const account = privateKeyToAccount(DEV_PRIVATE_KEY);
    return {
      address: account.address,
      kind: 'dev',
      client: createWalletClient({ account, chain, transport: http(RPC_URL) }),
    };
  });
  const [connecting, setConnecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const connect = useCallback(async () => {
    const provider = injectedProvider();
    if (!provider) {
      setError('No browser wallet found. Install OKX Wallet or MetaMask.');
      return;
    }
    setConnecting(true);
    setError(null);
    try {
      const [address] = await provider.request({ method: 'eth_requestAccounts' });
      await ensureChain(provider);
      setWallet({ address, kind: 'injected', client: createWalletClient({ account: address, chain, transport: custom(provider) }) });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => setWallet(null), []);

  // Keep the session in sync with the wallet: account switches replace it, chain switches drop it.
  useEffect(() => {
    const provider = injectedProvider();
    if (!provider || wallet?.kind !== 'injected') return;
    const onAccounts = (accounts: Address[]) => {
      const [next] = accounts;
      setWallet(next ? { address: next, kind: 'injected', client: createWalletClient({ account: next, chain, transport: custom(provider) }) } : null);
    };
    const onChain = (id: string) => {
      if (Number(id) !== chain.id) {
        setWallet(null);
        setError(`Wallet switched away from ${chain.name}. Reconnect to continue.`);
      }
    };
    provider.on('accountsChanged', onAccounts);
    provider.on('chainChanged', onChain);
    return () => {
      provider.removeListener('accountsChanged', onAccounts);
      provider.removeListener('chainChanged', onChain);
    };
  }, [wallet?.kind]);

  const value = useMemo(
    () => ({ wallet, connecting, error, hasInjected: !!injectedProvider(), connect, disconnect }),
    [wallet, connecting, error, connect, disconnect],
  );
  return <WalletContext.Provider value={value}>{children}</WalletContext.Provider>;
}

export function useWallet(): WalletState {
  const ctx = useContext(WalletContext);
  if (!ctx) throw new Error('useWallet outside WalletProvider');
  return ctx;
}

/**
 * Wait for a submitted transaction and fail loudly if it reverted. Public X Layer RPCs are
 * load-balanced and replicas can lag, so also wait (bounded) until reads see the receipt's block;
 * otherwise the UI re-reads stale state right after a confirmed write.
 */
export async function confirm(hash: Hash): Promise<TransactionReceipt> {
  const receipt = await publicClient.waitForTransactionReceipt({ hash });
  if (receipt.status !== 'success') throw new Error(`Transaction ${hash} reverted`);
  for (let i = 0; i < 20; i++) {
    if ((await publicClient.getBlockNumber({ cacheTime: 0 })) >= receipt.blockNumber) break;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return receipt;
}

/** Human-readable error, preferring the decoded custom error name from a contract revert. */
export function errorMessage(e: unknown): string {
  if (e instanceof BaseError) {
    const revert = e.walk((x) => x instanceof ContractFunctionRevertedError);
    if (revert instanceof ContractFunctionRevertedError) {
      const name = revert.data?.errorName;
      if (name) return `${name}${revert.data?.args?.length ? `(${revert.data.args.join(', ')})` : ''}`;
      if (revert.reason) return revert.reason;
    }
    return e.shortMessage;
  }
  return e instanceof Error ? e.message : String(e);
}
