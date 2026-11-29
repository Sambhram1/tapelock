# TapeLock project log

Built for **X Layer TapeOut Accelerate** (submission deadline 7 Dec 2026). Newest entries last.
Every address below is on X Layer mainnet (chain 196) unless marked testnet.

## 23 Nov 2026: idea, contracts, testnet

- **Direction chosen:** circuit-gated payments. An escrow whose release/refund rule is a TapeOut circuit, so the
  rule is public, fixed, and enforced onchain instead of by a middleman.
- **Read the live protocol first.** Verified TapeOut's processor interface against X Layer mainnet (TAP-02):
  netlist format (NAND/LATCH/REF records, big-endian), signals 0/1 as constants, inputs from signal 2, outputs are the
  last signals, bits packed LSB-first, `eval` is a view that refuses latched circuits, `isCPU` on the factory marks
  genuine processors.
- **`TapeLockEscrow.sol`** (Solidity 0.8.28, OpenZeppelin): `createEscrow` binds each circuit input to a signal (a named
  party's approval, or a deadline passing), checks the circuit is genuine, stateless and 1–2 outputs, does a trial
  `eval`, and pins the netlist hash. `settle` is permissionless: output 0 releases (minus fee), output 1 refunds. It
  reverts if the netlist ever changes. Voluntary release/refund, push-or-claim payouts, fee-on-transfer handling,
  a circuit registry so identical rules are reused, and a protocol fee capped at 1% and snapshotted per escrow.
- **Policy compiler in TypeScript:** a small expression language (`& | ^ !`, `atleast(k, …)`) compiled to hash-consed,
  constant-folded NAND netlists, plus a simulator that matches the onchain processor.
- **Templates:** milestone with auto-release, buyer protection, deadline deposit, 2-of-3 committee (reusing the
  community majority circuit FAB-Genisis #65 instead of taping out a new one).
- **Tests:** 25 unit/fuzz tests, fork tests against live mainnet circuits, and an equivalence test proving the testnet
  stand-in processor evaluates exactly like mainnet processors on every input.
- **Testnet** (TapeOut isn't deployed there, so a stand-in factory/processor with identical `eval`): escrow
  `0x2cfdE3DAC14D5Def7F279a66FE1D00a0727e0B4E`. Escrow #1 was created, signed and settled end to end.
- **Fixed on the way:** stale reads after confirmed transactions (load-balanced RPC replicas lagging), so `confirm()`
  now waits until reads reach the receipt's block. Deployment records are written only from confirmed receipts and
  checked onchain (`record-testnet.mjs`).

## 29 Nov 2026: mainnet

- **Found protocol changes on mainnet:** processor creation and transistor minting are now paid in BEM (ERC-20) after
  `approve`, not in OKB. Interfaces and fork tests updated.
- **Deployed `TapeLockEscrow` to X Layer mainnet:** `0x455e30CBd157C4e5303CCb8Ed922C8b006357117` (block 77195890),
  wired to the TapeOut factory `0x1f09DAeFA827f02CBb40967cc91b259763760761`, with FAB-Genisis #65 registered for the
  committee template. `record-mainnet.mjs` verifies the factory, owner and registration onchain before writing the
  record.
- **Taped out the other three templates** on the open "Stamp" processor `0xCc42b53B967F341534F285010F4ffF67107B958a`
  as circuits **#8 (milestone, 11 NAND gates), #9 (buyer protection, 8), #10 (deadline deposit, 6)**, buying all
  transistors in one mint so the BEM protocol fee was paid once.
- **`npm run verify:mainnet`:** reads each template's circuit back from mainnet the way the app does, runs `eval` on
  every input combination and compares it with the template's rule. All four match.

## 29 Nov 2026: product and UX

- Rewrote the UI for people who don't read logic expressions: rules render in plain English with party names
  ("Pays the freelancer when any one of these happens…"), with live ticks on the escrow page; circuit details moved
  under "Under the hood".
- Create page in three steps with inline validation and a live summary (what the payee receives after the fee,
  whether the rule is already onchain). Escrow page leads with the next step: "Waiting on you", "Ready to pay out",
  "Paid out". "Check it yourself" downloads the pinned circuit and re-runs it in the browser.
- New "How it works" page: a worked example, the real compiled NAND gates and stored bytes, who can do what, costs, FAQ.
- Visual system built around the product (paper, ink, one orange accent, IBM Plex bundled locally). Mobile checked at
  390 px.
- Tests: 44 web tests (compiler, simulator, templates, plain-language rules vs real rules on every input, routes, a
  guard that writes always sign with the client's account).

## 30 Nov 2026: hosted onchain on TapeOut DeWEB

- Implemented a publisher (`web/scripts/deweb.ts`) following TAP-10: opens the container of a circuit the team owns,
  uploads the build in 24 KB chunks (skipping files already onchain), activates the name, then reads every file back
  and checks its SHA-256. It refuses to write if TapeOut's site-store or payment contracts point at an unlisted
  implementation.
- Rehearsed the whole publish on a local fork of mainnet first, including resuming after an interruption.
- **Live:** https://8-2-436.tapekit.org (onchain name `8.2.436.tape`), stored in the container of TapeLock's own
  milestone circuit #8 (`0x9D3EB98022Cd08b33fA180188a925031c43e84Da`). 11 files, 808 KB, 40 upload transactions.
  Cost: 0.08 OKB container fee + 0.0037 OKB gas.
- Verified in a headless browser: pages load from the gateway, and the app reads the live mainnet contract from there.

## 30 Nov 2026: demo video

- Built with HyperFrames (HTML rendered to video): `video/`, rendered to `video/renders/tapelock-demo.mp4` (2:15).
- Real product footage: a full milestone escrow recorded in the app (create → lock 1,200 USD₮0 → sign → pay out
  1,194 USD₮0 → check it yourself) against the live mainnet contract on a local fork with a throwaway wallet, plus the
  live DeWEB site. Narration with the Kokoro voice; music from the HeyGen catalog.
- Found and fixed a bug while recording: the in-app dev wallet passed a bare address as the signer, so viem asked the
  node to sign. Writes now always use the client's own account, and a test guards it.

## Status and honest gaps

- Unaudited. Contracts are covered by unit, fuzz and live-network fork tests.
- The full browser flow has been run on a mainnet fork and on testnet. A run with a real browser wallet extension on
  mainnet is the next step.
- TapeOut's factory and site contracts are upgradeable by their operators; TapeLock pins netlist hashes, but those
  upgrades remain a trust assumption of the underlying protocol.
- Roadmap: TapeSend notifications ("you have an escrow to sign"), escrow links shareable as invoices, more templates.
