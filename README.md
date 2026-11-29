# TapeLock

Escrow whose release rule is a [TapeOut](https://github.com/TapeOutProtocol/TAPs) circuit on X Layer.

A payer locks OKB or USD₮0 and picks a policy, such as "client accepts, or the review window ends
without a dispute". The policy is compiled to NAND gates and taped out as a TapeOut circuit, and its
netlist hash is pinned to the escrow. Each circuit input is bound to a signal: a named party's
approval, or a deadline passing. Anyone can call `settle`. The contract packs the current signals,
runs the circuit with the processor's `eval`, and releases (output 0) or refunds (output 1). The
outcome can be re-checked in the browser by fetching the netlist and simulating it locally.

Built for X Layer TapeOut Accelerate.

**Live app:** https://8-2-436.tapekit.org (onchain site `8.2.436.tape`, served from TapeOut DeWEB on X Layer)

**Hackathon submission:** [SUBMISSION.md](SUBMISSION.md) · **Development log:** [PROJECT_LOG.md](PROJECT_LOG.md) ·
**Demo video:** [video/renders/tapelock-demo.mp4](video/renders/tapelock-demo.mp4) (2:15, built with HyperFrames in `video/`)

## Layout

| Path | What |
| --- | --- |
| `contracts/src/TapeLockEscrow.sol` | Escrow, signals, settlement, capped protocol fee (≤1%, snapshotted per escrow), circuit registry for reuse |
| `contracts/src/ITapeOut.sol` | TapeOut interfaces, read from the live X Layer implementations |
| `contracts/src/testnet/TestnetTapeOut.sol` | Stand-in processor/factory for X Layer testnet, where TapeOut is not deployed |
| `contracts/script/DeployTestnet.s.sol` | Testnet deployment (stand-in + escrow + template circuits) |
| `web/src/lib/circuit/` | Netlist codec, simulator, policy-expression → NAND compiler |
| `web/src/lib/templates.ts` | Milestone, buyer protection, deadline deposit, 2-of-3 committee |
| `web/src/pages/` | Create, escrow detail (sign / settle / verify), operator setup |

## TapeOut facts this relies on (checked against X Layer mainnet)

- Factory `0x1f09DAeFA827f02CBb40967cc91b259763760761`. `isCPU(processor)` marks genuine processors.
- `circuitInfo(id)` returns `(nIn, nOut, nLatch, nGates)`. `eval(id, inputs)` is a view function that
  reverts with `has latch: use step` for stateful circuits.
- Bits are packed LSB-first. Outputs are the last `nOut` signals.
- Tape-out burns one NAND transistor (ERC-1155 id 0) per gate. Transistors are bought in **BEM**;
  the tape-out fee is paid in OKB (0.0013). Creating a processor costs 0.1 BEM.
- The factory is not sealed: its owner can upgrade the circuit implementation. TapeLock pins
  netlist hashes, but implementation upgrades are a trust assumption.

## Develop

```sh
# contracts (Foundry)
cd contracts
forge test                                             # unit + fuzz
FORK_XLAYER=1 forge test --match-path 'test/*.fork.t.sol'   # against live X Layer mainnet
FORK_XLAYER=1 forge test --match-contract TestnetEquivalence

# web (Vite + React + viem)
cd web
npm install
npm test                 # compiler/simulator/template tests
npm run typecheck
npm run check:abi        # generated ABI matches contracts/out (run `forge build` first)
npm run check:templates  # contracts/deployments/templates.json matches the templates
npm run dev
npm run netlist -- --inputs a,b,c --release "atleast(2, a, b, c)" --table
```

## Deploy to X Layer testnet

```sh
cd contracts
forge script script/DeployTestnet.s.sol --rpc-url xlayer_testnet --broadcast --browser --slow
node script/record-testnet.mjs        # verifies onchain, writes deployments/ and web/.env.testnet
cd ../web && npm run build -- --mode testnet
```

## Publish to TapeOut DeWEB

The app is stored onchain in the container of circuit #8 on the Stamp processor
([TAP-10](https://github.com/TapeOutProtocol/TAPs/blob/main/TAPs/TAP-10.md)) and served by the tapekit.org gateway.

```sh
cd web
npm run build                                   # mainnet build (web/.env.production)
npm run deweb -- --circuit 8 --address 0x… --dry-run   # plan and cost, sends nothing
DEWEB_PRIVATE_KEY=0x… npm run deweb -- --circuit 8     # upload changed files, activate the name, read back and verify
```

First publish costs the 0.08 OKB container fee plus ~0.004 OKB gas; later publishes pay gas only for changed files.

## Status

Unaudited hackathon code. The mainnet integration is covered by fork tests.

**X Layer mainnet (chain 196)**, deployed against the live TapeOut factory:

| Contract | Address |
| --- | --- |
| TapeLockEscrow | `0x455e30CBd157C4e5303CCb8Ed922C8b006357117` |
| Milestone circuit | Stamp `0xCc42b53B967F341534F285010F4ffF67107B958a` #8 |
| Buyer-protection circuit | Stamp `0xCc42b53B967F341534F285010F4ffF67107B958a` #9 |
| Deadline-deposit circuit | Stamp `0xCc42b53B967F341534F285010F4ffF67107B958a` #10 |
| Committee circuit (2-of-3 majority) | FAB-Genisis `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` #65 (community circuit, reused) |

Record: `contracts/deployments/xlayer-mainnet.json`. Redeploy with:

```sh
cd contracts
forge script script/DeployMainnet.s.sol --rpc-url xlayer --broadcast --slow --account <keystore>
node script/record-mainnet.mjs        # verifies onchain, writes deployments/ and web/.env.production
forge script script/TapeOutTemplatesMainnet.s.sol --rpc-url xlayer --broadcast --slow --account <keystore>
cd ../web && npm run verify:mainnet   # every template's circuit vs its policy, on every input
```

**X Layer testnet (chain 1952)**, deployed and smoke-tested (create → sign → settle, escrow #1):

| Contract | Address |
| --- | --- |
| TapeLockEscrow | `0x2cfdE3DAC14D5Def7F279a66FE1D00a0727e0B4E` |
| TestnetFactory | `0x6E28AEAc51dC9d02b0696AF38BA4bcD6936497d7` |
| TestnetProcessor (template circuits #1–4) | `0x0C8c745f79A6fc22b0399505c5143E77c992bE65` |

TapeOut is not deployed on testnet, so the testnet build uses a stand-in processor whose eval matches the
mainnet processors (see `TestnetEquivalenceForkTest`). Record: `contracts/deployments/xlayer-testnet.json`.
