/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_RPC_URL?: string;
  readonly VITE_ESCROW_ADDRESS?: string;
  readonly VITE_TAPEOUT_PROCESSOR?: string;
  readonly VITE_DEV_PRIVATE_KEY?: string;
  readonly VITE_NETWORK?: 'mainnet' | 'testnet';
  readonly VITE_TAPEOUT_FACTORY?: string;
  readonly VITE_COMMITTEE_CIRCUIT?: string;
}

interface Window {
  ethereum?: import('viem').EIP1193Provider;
  okxwallet?: import('viem').EIP1193Provider;
}
