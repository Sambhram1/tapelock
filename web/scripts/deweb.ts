// Publishes the built app (web/dist) to TapeOut DeWEB on X Layer, following TAP-10:
//   https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md
//
//   DEWEB_PRIVATE_KEY=0x… npm run deweb -- --circuit 8            publish (opens the container if needed)
//   npm run deweb -- --circuit 8 --address 0x… --dry-run          plan and cost only, sends nothing
//   … --rpc http://127.0.0.1:8545                                   rehearse against a local fork
//
// The site lives in the container (ERC-6551 account) of a circuit you own. Files already onchain with
// the same SHA-256 are skipped, so re-publishing only uploads what changed. Every file is read back
// and hash-checked at the end.
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { extname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  createPublicClient,
  createWalletClient,
  formatEther,
  getAddress,
  http,
  parseAbi,
  toHex,
  type Address,
  type Hex,
} from 'viem';
import { privateKeyToAccount } from 'viem/accounts';
import { xLayer } from 'viem/chains';

// TAP-10 "Deployments", X Layer column. Implementations are pinned: refuse to write if a proxy was upgraded.
const AREA_CODE = 2;
const FACTORY: Address = '0x1f09DAeFA827f02CBb40967cc91b259763760761';
const OPENER: Address = '0x536adD8F30f03b69f6fbF29d425A816A0dC50106';
const SITE_REGISTRY: Address = '0xd6EFb7adCc9c83dC4924Ad56f6a8E4e969b9ADB6';
const DOMAIN_BINDING: Address = '0x68809Fd2fb343aA57D0aeB7f33Defe477c9666f9';
const ACCEPTED_IMPL: Record<string, Address[]> = {
  [SITE_REGISTRY]: ['0xa85c4143d1D4A77f54b8e4ecC9E6D1418Afea45f'],
  [DOMAIN_BINDING]: ['0x5eBF29b80789e548907C707530C3C7607C4347Df'],
};
const IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const GATEWAY = 'tapekit.org';
const CHUNK = 24_000;
const MAX_CHUNKS = 350;
const READ_SEGMENT = 98_304;

/** The app's processor: "Stamp", where TapeLock's template circuits were taped out. */
const DEFAULT_PROCESSOR: Address = '0xCc42b53B967F341534F285010F4ffF67107B958a';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.txt': 'text/plain; charset=utf-8',
};

const abi = {
  factory: parseAbi(['function cpuCount() view returns (uint256)', 'function cpuAt(uint256) view returns (address)']),
  processor: parseAbi(['function ownerOf(uint256) view returns (address)', 'function name() view returns (string)']),
  opener: parseAbi([
    'function FEE() view returns (uint256)',
    'function open(address circuits, uint256 tokenId) payable',
    'function accountOf(address circuits, uint256 tokenId) view returns (address)',
    'function isOpened(address circuits, uint256 tokenId) view returns (bool)',
  ]),
  registry: parseAbi([
    'function fileInfo(address container, string path) view returns (uint32 size, string contentType, bytes32 sha256Hash, uint40 updatedAt, uint256 chunkCount)',
    'function putFile(address container, string path, string contentType, bytes32 sha256Hash, bytes data)',
    'function appendChunk(address container, string path, uint256 expectIndex, bytes data)',
    'function readRange(address container, string path, uint256 offset, uint256 len) view returns (bytes)',
  ]),
  binding: parseAbi([
    'function monthlyFee() view returns (uint256)',
    'function isLive(string name, address container) view returns (bool)',
    'function bind(string name, address container, uint256 months) payable',
  ]),
};

function arg(name: string): string | undefined {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? process.argv[i + 1] : undefined;
}
const flag = (name: string) => process.argv.includes(`--${name}`);
function fail(msg: string): never {
  console.error(`deweb: ${msg}`);
  process.exit(1);
}

type SiteFile = { path: string; bytes: Buffer; sha256: Hex; contentType: string; chunks: Buffer[] };

function siteFiles(dir: string): SiteFile[] {
  const walk = (d: string): string[] =>
    readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
  const files = walk(dir).map((abs) => {
    const path = relative(dir, abs).split(sep).join('/');
    if (path === 'sw.js' || path.startsWith('.tape/')) fail(`${path} is reserved by DeWEB gateways (TAP-10 §8.8)`);
    const bytes = readFileSync(abs);
    const chunks: Buffer[] = [];
    for (let o = 0; o < bytes.length; o += CHUNK) chunks.push(bytes.subarray(o, o + CHUNK));
    if (chunks.length === 0) chunks.push(Buffer.alloc(0));
    if (chunks.length > MAX_CHUNKS) fail(`${path} is ${bytes.length} bytes; DeWEB files hold at most ${MAX_CHUNKS * CHUNK}`);
    const sha256 = `0x${createHash('sha256').update(bytes).digest('hex')}` as Hex;
    return { path, bytes, sha256, contentType: TYPES[extname(path)] ?? 'application/octet-stream', chunks };
  });
  // index.html last: the site switches to the new version only once all its assets are in place.
  return files.sort((a, b) => Number(a.path === 'index.html') - Number(b.path === 'index.html') || a.path.localeCompare(b.path));
}

async function main() {
  const dir = resolve(fileURLToPath(new URL('..', import.meta.url)), arg('dir') ?? 'dist');
  const circuitId = BigInt(arg('circuit') ?? fail('--circuit <id> is required (a circuit you own)'));
  const processor = getAddress(arg('processor') ?? DEFAULT_PROCESSOR);
  const rpc = arg('rpc') ?? process.env.XLAYER_RPC_URL ?? 'https://rpc.xlayer.tech';
  const dryRun = flag('dry-run');
  const key = process.env.DEWEB_PRIVATE_KEY as Hex | undefined;
  const account = key ? privateKeyToAccount(key) : undefined;
  const from = account?.address ?? (arg('address') ? getAddress(arg('address')!) : fail('set DEWEB_PRIVATE_KEY, or pass --address with --dry-run'));
  if (!account && !dryRun) fail('DEWEB_PRIVATE_KEY is required to publish');

  const transport = http(rpc, { retryCount: 8, retryDelay: 1500, timeout: 60_000 });
  const pub = createPublicClient({ chain: xLayer, transport, batch: { multicall: true } });
  const wallet = account ? createWalletClient({ account, chain: xLayer, transport }) : undefined;
  if ((await pub.getChainId()) !== xLayer.id) fail(`RPC is not X Layer mainnet (chain ${xLayer.id})`);

  for (const [proxy, accepted] of Object.entries(ACCEPTED_IMPL)) {
    const impl = getAddress(`0x${(await pub.getStorageAt({ address: proxy as Address, slot: IMPL_SLOT }))!.slice(-40)}`);
    if (!accepted.includes(impl)) fail(`${proxy} now points at ${impl}, which TAP-10 does not list as accepted. Stop and check the spec.`);
  }

  const owner = await pub.readContract({ address: processor, abi: abi.processor, functionName: 'ownerOf', args: [circuitId] });
  if (owner.toLowerCase() !== from.toLowerCase()) fail(`circuit #${circuitId} belongs to ${owner}, not ${from}`);

  const cpuCount = await pub.readContract({ address: FACTORY, abi: abi.factory, functionName: 'cpuCount' });
  const cpus = await Promise.all(
    Array.from({ length: Number(cpuCount) }, (_, i) => pub.readContract({ address: FACTORY, abi: abi.factory, functionName: 'cpuAt', args: [BigInt(i)] })),
  );
  const processorNumber = cpus.findIndex((a) => a.toLowerCase() === processor.toLowerCase());
  if (processorNumber < 0) fail(`${processor} is not a TapeOut processor`);
  const name = `${circuitId}.${AREA_CODE}.${processorNumber}.tape`;
  const url = `https://${circuitId}-${AREA_CODE}-${processorNumber}.${GATEWAY}`;

  const container = await pub.readContract({ address: OPENER, abi: abi.opener, functionName: 'accountOf', args: [processor, circuitId] });
  const opened = await pub.readContract({ address: OPENER, abi: abi.opener, functionName: 'isOpened', args: [processor, circuitId] });
  const openFee = opened ? 0n : await pub.readContract({ address: OPENER, abi: abi.opener, functionName: 'FEE' });

  const files = siteFiles(dir);
  if (!files.some((f) => f.path === 'index.html')) fail(`${dir} has no index.html; run npm run build first`);
  const plan = await Promise.all(
    files.map(async (f) => {
      const [size, , sha] = await pub.readContract({ address: SITE_REGISTRY, abi: abi.registry, functionName: 'fileInfo', args: [container, f.path] });
      return { f, upToDate: size === f.bytes.length && sha === f.sha256 };
    }),
  );
  const todo = plan.filter((p) => !p.upToDate).map((p) => p.f);
  const live = await pub.readContract({ address: DOMAIN_BINDING, abi: abi.binding, functionName: 'isLive', args: [name, container] });
  const monthlyFee = await pub.readContract({ address: DOMAIN_BINDING, abi: abi.binding, functionName: 'monthlyFee' });
  // With no fee, bind for ten years; otherwise one month and let the holder decide on renewals.
  const months = monthlyFee === 0n ? 120n : 1n;
  const gasPrice = await pub.getGasPrice();
  // Measured on a mainnet fork: a full 24 KB chunk costs ~5.4M gas. Actual gas is printed per tx.
  const chunkCount = todo.reduce((n, f) => n + f.chunks.length, 0);
  const estGas = BigInt(chunkCount) * 5_600_000n + (live ? 0n : 200_000n);

  console.log(`site       ${name}  →  ${url}`);
  console.log(`circuit    #${circuitId} on processor ${processorNumber} (${processor}), owner ${owner}`);
  console.log(`container  ${container} (${opened ? 'opened' : `not opened: one-time fee ${formatEther(openFee)} OKB`})`);
  console.log(`files      ${files.length} (${files.reduce((n, f) => n + f.bytes.length, 0)} bytes); ${todo.length} to upload in ${chunkCount} chunk tx`);
  for (const f of todo) console.log(`           ${f.path}  ${f.bytes.length} B  ${f.chunks.length} chunk(s)`);
  console.log(`name       ${live ? 'already active' : `bind for ${months} month(s), fee ${formatEther(monthlyFee * months)} OKB`}`);
  console.log(`estimate   ${formatEther(openFee + (live ? 0n : monthlyFee * months) + estGas * gasPrice)} OKB (fees + ~${estGas} gas at ${gasPrice} wei)`);
  console.log(`balance    ${formatEther(await pub.getBalance({ address: from }))} OKB`);
  if (dryRun) return;

  let spentGas = 0n;
  const send = async (label: string, request: Parameters<NonNullable<typeof wallet>['writeContract']>[0]) => {
    const hash = await wallet!.writeContract(request);
    const r = await pub.waitForTransactionReceipt({ hash, timeout: 180_000 });
    if (r.status !== 'success') fail(`${label} reverted: ${hash}`);
    spentGas += r.gasUsed * r.effectiveGasPrice;
    console.log(`  ✓ ${label}  gas ${r.gasUsed}  ${hash}`);
  };

  if (!opened) {
    const { request } = await pub.simulateContract({ account, address: OPENER, abi: abi.opener, functionName: 'open', args: [processor, circuitId], value: openFee });
    await send('open container', request);
  }
  for (const f of todo) {
    const first = await pub.simulateContract({
      account,
      address: SITE_REGISTRY,
      abi: abi.registry,
      functionName: 'putFile',
      args: [container, f.path, f.contentType, f.sha256, toHex(f.chunks[0])],
    });
    await send(`${f.path} 1/${f.chunks.length}`, first.request);
    for (let i = 1; i < f.chunks.length; i++) {
      const next = await pub.simulateContract({
        account,
        address: SITE_REGISTRY,
        abi: abi.registry,
        functionName: 'appendChunk',
        args: [container, f.path, BigInt(i), toHex(f.chunks[i])],
      });
      await send(`${f.path} ${i + 1}/${f.chunks.length}`, next.request);
    }
  }
  if (!live) {
    const { request } = await pub.simulateContract({
      account,
      address: DOMAIN_BINDING,
      abi: abi.binding,
      functionName: 'bind',
      args: [name, container, months],
      value: monthlyFee * months,
    });
    await send(`activate ${name}`, request);
  }

  // Read every file back as a gateway would (TAP-10 §7.1) and check size and SHA-256.
  for (const f of files) {
    const parts: Buffer[] = [];
    for (let o = 0; o < f.bytes.length; o += READ_SEGMENT) {
      const seg = await pub.readContract({ address: SITE_REGISTRY, abi: abi.registry, functionName: 'readRange', args: [container, f.path, BigInt(o), BigInt(READ_SEGMENT)] });
      parts.push(Buffer.from(seg.slice(2), 'hex'));
    }
    const got = Buffer.concat(parts);
    const sha = `0x${createHash('sha256').update(got).digest('hex')}`;
    if (got.length !== f.bytes.length || sha !== f.sha256) fail(`read-back mismatch for ${f.path}: ${got.length} B, ${sha}`);
  }
  const nowLive = await pub.readContract({ address: DOMAIN_BINDING, abi: abi.binding, functionName: 'isLive', args: [name, container] });
  if (!nowLive) fail(`${name} is not active after binding`);
  console.log(`\nverified   all ${files.length} files read back from chain with matching SHA-256; ${name} is active`);
  console.log(`spent      ${formatEther(spentGas)} OKB gas + ${formatEther(openFee + (live ? 0n : monthlyFee * months))} OKB fees`);
  console.log(`live at    ${url}`);
}

await main();
