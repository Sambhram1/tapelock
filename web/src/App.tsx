import { getAddress, isAddress, type Address } from 'viem';
import { ESCROW_ADDRESS, EXPLORER, IS_TESTNET, NET } from './config';
import { Logo, short } from './components/ui';
import { useWallet, WalletProvider } from './lib/wallet';
import { Create } from './pages/Create';
import { EscrowPage } from './pages/EscrowPage';
import { Home } from './pages/Home';
import { HowItWorks } from './pages/HowItWorks';
import { ESCROW_OVERRIDE_KEY, Setup } from './pages/Setup';
import { useRoute } from './router';

/** Build-time address wins; a locally deployed one (from the setup page) is used otherwise. */
function escrowAddress(): Address | undefined {
  if (ESCROW_ADDRESS) return ESCROW_ADDRESS;
  const local = localStorage.getItem(ESCROW_OVERRIDE_KEY);
  return local && isAddress(local) ? getAddress(local) : undefined;
}

function WalletButton() {
  const { wallet, connect, disconnect, connecting, error } = useWallet();
  return (
    <div className="wallet">
      <span className={`net${IS_TESTNET ? ' testnet' : ''}`}>{NET.label}</span>
      {wallet ? (
        <button className="btn secondary" onClick={disconnect} title="Disconnect this wallet">
          {wallet.kind === 'dev' && <span className="badge warn">dev</span>}
          <span className="mono">{short(wallet.address)}</span>
        </button>
      ) : (
        <button className="btn primary" onClick={connect} disabled={connecting}>
          {connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      )}
      {error && (
        <span className="wallet-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}

function Shell() {
  const route = useRoute();
  const escrow = escrowAddress();
  let page;
  if (route.page === 'setup') page = <Setup escrow={escrow} />;
  else if (route.page === 'how') page = <HowItWorks escrow={escrow} />;
  else if (!escrow)
    page = (
      <div className="not-found">
        <h1>Not deployed yet</h1>
        <p className="muted">
          This build has no TapeLock escrow address. An operator can deploy one on the <a href="#/setup">setup page</a>.
        </p>
      </div>
    );
  else if (route.page === 'home') page = <Home escrow={escrow} />;
  else if (route.page === 'new') page = <Create key={route.template ?? ''} escrow={escrow} initialTemplate={route.template} />;
  else if (route.page === 'escrow') page = <EscrowPage key={route.id.toString()} escrow={escrow} id={route.id} />;
  else
    page = (
      <div className="not-found">
        <h1>Page not found</h1>
        <p className="muted">
          <a href="#/">Back to your escrows</a>
        </p>
      </div>
    );

  return (
    <>
      <header className="top">
        <a href="#/" className="logo" aria-label="TapeLock home">
          <Logo /> TapeLock
        </a>
        <nav>
          <a href="#/" className={route.page === 'home' ? 'active' : ''}>
            Escrows
          </a>
          <a href="#/new" className={route.page === 'new' ? 'active' : ''}>
            New escrow
          </a>
          <a href="#/how" className={route.page === 'how' ? 'active' : ''}>
            How it works
          </a>
        </nav>
        <WalletButton />
      </header>
      <main>{page}</main>
      <footer>
        <span>
          Rules run as <a href="https://github.com/TapeOutProtocol/TAPs" target="_blank" rel="noreferrer">TapeOut</a> circuits on X Layer.
          Unaudited: keep amounts small.
        </span>
        <span>
          <a href={`${EXPLORER}/address/${escrow ?? ''}`} target="_blank" rel="noreferrer">
            Contract
          </a>{' '}
          · <a href="#/setup">Operator setup</a>
        </span>
      </footer>
    </>
  );
}

export default function App() {
  return (
    <WalletProvider>
      <Shell />
    </WalletProvider>
  );
}
