# TapeLock: X Layer TapeOut Accelerate submission

## Elevator pitch

**TapeLock is escrow where a rule, not a middleman, decides who gets paid.** A client and a freelancer agree on a
rule they can both read ("pay when the client accepts, or after 7 days with no dispute"). TapeLock compiles that
rule into a TapeOut circuit on X Layer and locks the money behind it. Anyone can settle it, and nobody can bend the
rule later, including us. It takes 0.5% when money is paid out, and refunds are free.

## Links

| | |
| --- | --- |
| Live app (onchain, TapeOut DeWEB) | https://8-2-436.tapekit.org · onchain name `8.2.436.tape` |
| Source code | https://github.com/Sambhram1/tapelock |
| Demo video (2:15) | `video/renders/tapelock-demo.mp4` in the repo |
| Development log | [PROJECT_LOG.md](PROJECT_LOG.md) |

## The problem

Freelancers deliver and wait weeks to be paid; buyers pay for goods that never arrive. The usual fix is an escrow
service, a middleman who holds the money, takes a cut, can freeze funds, and decides disputes. You end up trusting a
person, not a rule. Smart-contract escrows exist, but their rules are hard-coded by the developer or written in code
that the two people involved can't read.

## The product

1. **Pick a deal type:** milestone with auto-release, buyer protection, deliver-by-deadline deposit, 2-of-3
   committee payout, or write a custom rule.
2. **See the rule in plain English** before anything is signed, e.g. "Pays the freelancer when any one of these
   happens: client accepts the work · arbiter rules for the freelancer · review window ends and the client has not
   disputed."
3. **Lock OKB or USD₮0.** The rule's TapeOut circuit is pinned to the escrow by its netlist hash.
4. **Approve, or let time pass.** Each party signs their own conditions from their wallet; deadlines flip by
   themselves. The escrow page always shows the next step.
5. **Anyone settles.** The contract packs the current signals, runs the circuit with the processor's `eval`, and pays
   out (output 0) or refunds (output 1).
6. **Check it yourself.** Any visitor can download the pinned circuit and re-run it in the browser against the chain.

## Users

- **Freelancers and agencies** with their clients: milestone payments with auto-release and an arbiter for disputes.
- **Peer-to-peer and social-commerce sellers, OTC desks:** buyer protection where the seller can cancel and an arbiter
  decides disagreements.
- **Pre-orders, deposits and bounties with a due date:** money back automatically if delivery isn't confirmed in time.
- **DAOs, grant committees and treasuries:** 2-of-3 committee payouts.

## Revenue model

- **0.5% protocol fee on payouts**, taken only when money goes to the payee. Capped at 1% in the contract and
  snapshotted per escrow, so it can never change on an existing escrow.
- **Refunds are free.**
- **Ready-made rules cost users nothing extra:** each rule's circuit is taped out once and reused by every escrow with
  the same rule. New custom rules pay TapeOut's one-time tape-out cost (transistors in BEM + 0.0013 OKB).
- Roadmap: paid templates and arbiter marketplaces for specific industries, invoice links, team accounts.

## TapeOut features used

| Feature | How TapeLock uses it |
| --- | --- |
| **TapeOut circuits** | Every escrow rule is a NAND-gate circuit; settlement calls the processor's `eval` onchain. Template circuits taped out on the Stamp processor: #8 milestone (11 gates), #9 buyer protection (8), #10 deadline deposit (6). |
| **Community circuit reuse** | The 2-of-3 committee deal reuses FAB-Genisis #65, a community majority circuit, proven equal to the rule. |
| **Processor registry** (`isCPU`) | The escrow only accepts circuits from genuine TapeOut processors. |
| **Transistors (BEM)** | Tape-outs mint NAND transistors with BEM; the app's tape-out flow handles approve → mint → tape out → register. |
| **DeWEB** (TAP-10) | The whole app is stored onchain in the container of circuit #8 and served via the tapekit.org gateway: https://8-2-436.tapekit.org |
| **Policy compiler** (TapeLock's own) | Turns readable rules into hash-consed NAND netlists in the TapeOut format; anyone can tape out a new rule from the app. |

## Contracts and circuits (X Layer mainnet, chain 196)

| | Address / ID |
| --- | --- |
| TapeLockEscrow | `0x455e30CBd157C4e5303CCb8Ed922C8b006357117` |
| TapeOut factory | `0x1f09DAeFA827f02CBb40967cc91b259763760761` |
| Processor (Stamp) + circuit IDs | `0xCc42b53B967F341534F285010F4ffF67107B958a` · #8, #9, #10 |
| Processor (FAB-Genisis) + circuit ID | `0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6` · #65 |
| DeWEB site container | `0x9D3EB98022Cd08b33fA180188a925031c43e84Da` (circuit #8 on Stamp) |

## Verification

- Contracts: 28 unit/fuzz tests, fork tests against live mainnet circuits, testnet stand-in proven equivalent to
  mainnet processors.
- `npm run verify:mainnet`: every template's live circuit matches its rule on every input combination.
- DeWEB publish reads every file back from chain and checks SHA-256.
- Web: 44 tests, including plain-language rule rendering checked against the real rule on every input.

Unaudited hackathon code; keep amounts small.
