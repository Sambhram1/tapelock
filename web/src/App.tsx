import { getAddress, isAddress, type Address } from 'viem';
import { ESCROW_ADDRESS } from './config';
import { short } from './components/ui';
import { useWallet, WalletProvider } from './lib/wallet';
import { Create } from './pages/Create';
import { EscrowPage } from './pages/EscrowPage';
import { Home } from './pages/Home';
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
      {wallet ? (
        <button className="btn secondary" onClick={disconnect} title="Disconnect">
          {wallet.kind === 'dev' && <span className="badge warn">dev</span>} {short(wallet.address)}
        </button>
      ) : (
        <button className="btn primary" onClick={connect} disabled={connecting}>
          {connecting ? 'Connecting…' : 'Connect wallet'}
        </button>
      )}
      {error && (
        <span className="error small" role="alert">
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
  else if (!escrow)
    page = (
      <div className="card">
        <h1>Not deployed yet</h1>
        <p>
          This build has no TapeLock escrow address. An operator can deploy one on the <a href="#/setup">setup page</a>.
        </p>
      </div>
    );
  else if (route.page === 'home') page = <Home escrow={escrow} />;
  else if (route.page === 'new') page = <Create escrow={escrow} />;
  else if (route.page === 'escrow') page = <EscrowPage key={route.id.toString()} escrow={escrow} id={route.id} />;
  else page = <p>Page not found. <a href="#/">Go home</a></p>;

  return (
    <>
      <header className="top">
        <a href="#/" className="logo" aria-label="TapeLock home">
          <span className="logo-mark" aria-hidden>
            ⊼
          </span>{' '}
          TapeLock
        </a>
        <nav>
          <a href="#/" className={route.page === 'home' ? 'active' : ''}>
            Escrows
          </a>
          <a href="#/new" className={route.page === 'new' ? 'active' : ''}>
            New escrow
          </a>
        </nav>
        <WalletButton />
      </header>
      <main>{page}</main>
      <footer>
        Settlement logic runs on <a href="https://github.com/TapeOutProtocol/TAPs" target="_blank" rel="noreferrer">TapeOut</a> circuits on
        X Layer. Contracts are unaudited; use small amounts. <a href="#/setup">Operator setup</a>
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
