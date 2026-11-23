// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TapeLockEscrow} from "../src/TapeLockEscrow.sol";
import {ITapeOutFactory, ITapeOutProcessor} from "../src/ITapeOut.sol";
import {
    MockProcessor,
    MockFactory,
    MockToken,
    FeeOnTransferToken,
    BlocklistToken,
    HostileReceiver
} from "./mocks/Mocks.sol";

contract TapeLockEscrowTest is Test {
    // Netlists produced by `npm run netlist` (web/src/lib/circuit), MAJ3 is live X Layer circuit 65.
    bytes constant MAJ3 = hex"000000020000030000000200000400000003000004000000050000060000000800000800000009000007";
    bytes constant CLIENT_OR_DEADLINE = hex"000000020000020000000300000300000004000005"; // release = client | deadline
    bytes constant BOTH_OUTPUTS = hex"00000002000002000000020000020000000300000300000004000004"; // release = a, refund = a
    // inputs buyer, arbiterRelease, seller, arbiterRefund
    // release = buyer | arbiterRelease ; refund = seller | (arbiterRefund & !arbiterRelease)
    bytes constant DISPUTE =
        hex"00000002000002000000030000030000000600000700000005000007000000040000040000000900000a000000060000070000000900000a";
    bytes constant WITH_LATCH = hex"0100000200000004000004"; // LATCH(a), NAND(latch, latch)

    uint16 constant FEE_BPS = 50;

    MockProcessor cpu;
    MockFactory factory;
    TapeLockEscrow escrow;
    MockToken usd;

    address owner = makeAddr("owner");
    address treasury = makeAddr("treasury");
    address payer = makeAddr("payer");
    address payee = makeAddr("payee");
    address arbiter = makeAddr("arbiter");
    address stranger = makeAddr("stranger");

    uint256 maj3;
    uint256 clientOrDeadline;
    uint256 bothOutputs;
    uint256 dispute;

    function setUp() public {
        cpu = new MockProcessor();
        factory = new MockFactory();
        factory.register(address(cpu));
        escrow = new TapeLockEscrow(ITapeOutFactory(address(factory)), owner, FEE_BPS, treasury);
        usd = new MockToken();
        maj3 = cpu.tapeout(MAJ3, 3, 1);
        clientOrDeadline = cpu.tapeout(CLIENT_OR_DEADLINE, 2, 1);
        bothOutputs = cpu.tapeout(BOTH_OUTPUTS, 1, 2);
        dispute = cpu.tapeout(DISPUTE, 4, 2);
        vm.deal(payer, 100 ether);
    }

    // ------------------------------------------------------------ helpers

    function _approval(address who) internal pure returns (TapeLockEscrow.Input memory) {
        return TapeLockEscrow.Input(TapeLockEscrow.InputKind.Approval, who, 0);
    }

    function _after(uint64 at) internal pure returns (TapeLockEscrow.Input memory) {
        return TapeLockEscrow.Input(TapeLockEscrow.InputKind.After, address(0), at);
    }

    function _maj3Inputs() internal view returns (TapeLockEscrow.Input[] memory ins) {
        ins = new TapeLockEscrow.Input[](3);
        ins[0] = _approval(payer);
        ins[1] = _approval(payee);
        ins[2] = _approval(arbiter);
    }

    function _create(uint256 circuit, TapeLockEscrow.Input[] memory ins, uint256 amount) internal returns (uint256) {
        vm.prank(payer);
        return escrow.createEscrow{value: amount}(
            payee, address(0), amount, ITapeOutProcessor(address(cpu)), uint64(circuit), ins, "job"
        );
    }

    function _status(uint256 id) internal view returns (TapeLockEscrow.Status) {
        (TapeLockEscrow.Escrow memory e,) = escrow.getEscrow(id);
        return e.status;
    }

    // ------------------------------------------------------------ happy paths

    function test_majority_release_pays_payee_minus_fee() public {
        uint256 id = _create(maj3, _maj3Inputs(), 10 ether);
        assertEq(address(escrow).balance, 10 ether);

        vm.prank(payer);
        escrow.approve(id, 0);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NothingToSettle.selector, id));
        escrow.settle(id);

        vm.prank(arbiter);
        escrow.approve(id, 2);
        (bool release, bool refund) = escrow.preview(id);
        assertTrue(release);
        assertFalse(refund);

        vm.prank(stranger); // settlement is permissionless
        escrow.settle(id);
        assertEq(payee.balance, 9.95 ether);
        assertEq(treasury.balance, 0.05 ether);
        assertEq(address(escrow).balance, 0);
        assertEq(uint8(_status(id)), uint8(TapeLockEscrow.Status.Released));

        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.EscrowNotOpen.selector, id));
        escrow.settle(id);
    }

    function test_revoke_removes_signal() public {
        uint256 id = _create(maj3, _maj3Inputs(), 1 ether);
        vm.prank(payer);
        escrow.approve(id, 0);
        vm.prank(payee);
        escrow.approve(id, 1);
        vm.prank(payer);
        escrow.revoke(id, 0);
        assertEq(escrow.inputBits(id), 2);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NothingToSettle.selector, id));
        escrow.settle(id);
    }

    function test_time_input_auto_releases_after_deadline() public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](2);
        ins[0] = _approval(payer);
        ins[1] = _after(uint64(block.timestamp + 7 days));
        uint256 id = _create(clientOrDeadline, ins, 1 ether);

        vm.warp(block.timestamp + 7 days - 1);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NothingToSettle.selector, id));
        escrow.settle(id);

        vm.warp(block.timestamp + 1);
        assertEq(escrow.inputBits(id), 2);
        escrow.settle(id);
        assertEq(payee.balance, 0.995 ether);
    }

    function test_dispute_circuit_refund_and_arbiter_paths() public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](4);
        ins[0] = _approval(payer); // buyer releases
        ins[1] = _approval(arbiter); // arbiter releases
        ins[2] = _approval(payee); // seller refunds
        ins[3] = _approval(arbiter); // arbiter refunds

        // arbiter rules for refund
        uint256 a = _create(dispute, ins, 2 ether);
        vm.prank(arbiter);
        escrow.approve(a, 3);
        escrow.settle(a);
        assertEq(payer.balance, 100 ether - 2 ether + 2 ether);
        assertEq(uint8(_status(a)), uint8(TapeLockEscrow.Status.Refunded));

        // arbiter flips to release: release input dominates its own refund input
        uint256 b = _create(dispute, ins, 2 ether);
        vm.startPrank(arbiter);
        escrow.approve(b, 3);
        escrow.approve(b, 1);
        vm.stopPrank();
        (bool release, bool refund) = escrow.preview(b);
        assertTrue(release && !refund);
        escrow.settle(b);
        assertEq(payee.balance, 1.99 ether);

        // arbiter appears once in its involvement index even with two inputs
        assertEq(escrow.involvedCount(arbiter), 2);
    }

    function test_release_wins_when_both_outputs_set() public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](1);
        ins[0] = _approval(arbiter);
        uint256 id = _create(bothOutputs, ins, 1 ether);
        vm.prank(arbiter);
        escrow.approve(id, 0);
        escrow.settle(id);
        assertEq(uint8(_status(id)), uint8(TapeLockEscrow.Status.Released));
    }

    function test_voluntary_exits() public {
        uint256 a = _create(maj3, _maj3Inputs(), 1 ether);
        vm.prank(stranger);
        vm.expectRevert(TapeLockEscrow.NotParty.selector);
        escrow.releaseVoluntarily(a);
        vm.prank(payee);
        vm.expectRevert(TapeLockEscrow.NotParty.selector);
        escrow.releaseVoluntarily(a);
        vm.prank(payer);
        escrow.releaseVoluntarily(a);
        assertEq(payee.balance, 0.995 ether);

        uint256 b = _create(maj3, _maj3Inputs(), 1 ether);
        vm.prank(payer);
        vm.expectRevert(TapeLockEscrow.NotParty.selector);
        escrow.refundVoluntarily(b);
        vm.prank(payee);
        escrow.refundVoluntarily(b);
        assertEq(payer.balance, 100 ether - 1 ether);
    }

    // ------------------------------------------------------------ ERC-20

    function test_erc20_escrow() public {
        usd.mint(payer, 1_000e6);
        vm.startPrank(payer);
        usd.approve(address(escrow), 1_000e6);
        uint256 id = escrow.createEscrow(
            payee, address(usd), 1_000e6, ITapeOutProcessor(address(cpu)), uint64(maj3), _maj3Inputs(), "usd"
        );
        escrow.approve(id, 0);
        vm.stopPrank();
        vm.prank(payee);
        escrow.approve(id, 1);
        escrow.settle(id);
        assertEq(usd.balanceOf(payee), 995e6);
        assertEq(usd.balanceOf(treasury), 5e6);
    }

    function test_fee_on_transfer_token_escrows_received_amount() public {
        FeeOnTransferToken tax = new FeeOnTransferToken();
        tax.mint(payer, 100e18);
        vm.startPrank(payer);
        tax.approve(address(escrow), 100e18);
        uint256 id = escrow.createEscrow(
            payee, address(tax), 100e18, ITapeOutProcessor(address(cpu)), uint64(maj3), _maj3Inputs(), ""
        );
        vm.stopPrank();
        (TapeLockEscrow.Escrow memory e,) = escrow.getEscrow(id);
        assertEq(e.amount, 99e18);
        vm.prank(payee);
        escrow.refundVoluntarily(id); // must not revert for lack of funds
        assertEq(tax.balanceOf(address(escrow)), 0);
    }

    function test_blocklisted_payee_payout_becomes_claimable() public {
        BlocklistToken blk = new BlocklistToken();
        blk.mint(payer, 100e18);
        vm.startPrank(payer);
        blk.approve(address(escrow), 100e18);
        uint256 id = escrow.createEscrow(
            payee, address(blk), 100e18, ITapeOutProcessor(address(cpu)), uint64(maj3), _maj3Inputs(), ""
        );
        vm.stopPrank();
        blk.setBlocked(payee, true);
        vm.prank(payer);
        escrow.releaseVoluntarily(id); // settlement still completes
        assertEq(escrow.claimable(address(blk), payee), 99.5e18);

        blk.setBlocked(payee, false);
        vm.prank(payee);
        escrow.claim(address(blk));
        assertEq(blk.balanceOf(payee), 99.5e18);
        vm.prank(payee);
        vm.expectRevert(TapeLockEscrow.NothingToClaim.selector);
        escrow.claim(address(blk));
    }

    // ------------------------------------------------------------ hostile receivers

    function test_rejecting_receiver_does_not_block_settlement() public {
        HostileReceiver bad = new HostileReceiver();
        vm.prank(payer);
        uint256 id = escrow.createEscrow{value: 1 ether}(
            address(bad), address(0), 1 ether, ITapeOutProcessor(address(cpu)), uint64(maj3), _maj3Inputs(), ""
        );
        vm.prank(payer);
        escrow.releaseVoluntarily(id);
        assertEq(escrow.claimable(address(0), address(bad)), 0.995 ether);
        assertEq(address(escrow).balance, 0.995 ether);
    }

    function test_reentrant_receiver_cannot_double_spend() public {
        HostileReceiver bad = new HostileReceiver();
        // Two escrows paying `bad`; on payout of the first it tries to settle the second.
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](1);
        ins[0] = _approval(payer);
        vm.startPrank(payer);
        uint256 first = escrow.createEscrow{value: 1 ether}(
            address(bad), address(0), 1 ether, ITapeOutProcessor(address(cpu)), uint64(bothOutputs), ins, ""
        );
        uint256 second = escrow.createEscrow{value: 1 ether}(
            address(bad), address(0), 1 ether, ITapeOutProcessor(address(cpu)), uint64(bothOutputs), ins, ""
        );
        escrow.approve(first, 0);
        escrow.approve(second, 0);
        vm.stopPrank();
        bad.configure(HostileReceiver.Mode.Reenter, address(escrow), abi.encodeCall(escrow.settle, (second)));

        escrow.settle(first);
        assertFalse(bad.reentered());
        assertEq(escrow.claimable(address(0), address(bad)), 0.995 ether); // first payout deferred, not lost
        assertEq(uint8(_status(second)), uint8(TapeLockEscrow.Status.Open));
        assertEq(address(escrow).balance, 1 ether + 0.995 ether);
    }

    // ------------------------------------------------------------ validation

    function test_rejects_unregistered_processor() public {
        MockProcessor rogue = new MockProcessor();
        uint256 c = rogue.tapeout(MAJ3, 3, 1);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NotACircuitProcessor.selector, address(rogue)));
        escrow.createEscrow{value: 1}(
            payee, address(0), 1, ITapeOutProcessor(address(rogue)), uint64(c), _maj3Inputs(), ""
        );
    }

    function test_rejects_stateful_and_oversized_circuits() public {
        uint256 latch = cpu.tapeout(WITH_LATCH, 2, 1);
        TapeLockEscrow.Input[] memory two = new TapeLockEscrow.Input[](2);
        two[0] = _approval(payer);
        two[1] = _approval(payee);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.UnsupportedCircuit.selector, 2, 1, 1));
        escrow.createEscrow{value: 1}(payee, address(0), 1, ITapeOutProcessor(address(cpu)), uint64(latch), two, "");

        uint256 threeOut = cpu.tapeout(MAJ3, 3, 3);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.UnsupportedCircuit.selector, 3, 3, 0));
        escrow.createEscrow{value: 1}(
            payee, address(0), 1, ITapeOutProcessor(address(cpu)), uint64(threeOut), _maj3Inputs(), ""
        );
    }

    function test_rejects_bad_inputs_and_amounts() public {
        TapeLockEscrow.Input[] memory ins = _maj3Inputs();
        ITapeOutProcessor p = ITapeOutProcessor(address(cpu));

        vm.startPrank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.InputCountMismatch.selector, 2, 3));
        escrow.createEscrow{value: 1}(payee, address(0), 1, p, uint64(clientOrDeadline), ins, "");

        ins[1] = TapeLockEscrow.Input(TapeLockEscrow.InputKind.Approval, address(0), 0);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.InvalidInput.selector, 1));
        escrow.createEscrow{value: 1}(payee, address(0), 1, p, uint64(maj3), ins, "");

        ins[1] = TapeLockEscrow.Input(TapeLockEscrow.InputKind.After, payee, 5);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.InvalidInput.selector, 1));
        escrow.createEscrow{value: 1}(payee, address(0), 1, p, uint64(maj3), ins, "");

        ins = _maj3Inputs();
        vm.expectRevert(TapeLockEscrow.InvalidAmount.selector);
        escrow.createEscrow{value: 2}(payee, address(0), 1, p, uint64(maj3), ins, "");
        vm.expectRevert(TapeLockEscrow.InvalidAmount.selector);
        escrow.createEscrow{value: 0}(payee, address(0), 0, p, uint64(maj3), ins, "");
        vm.expectRevert(TapeLockEscrow.InvalidAmount.selector);
        escrow.createEscrow{value: 1}(payee, address(usd), 1, p, uint64(maj3), ins, "");
        vm.expectRevert(TapeLockEscrow.InvalidPayee.selector);
        escrow.createEscrow{value: 1}(address(0), address(0), 1, p, uint64(maj3), ins, "");
        vm.stopPrank();
    }

    function test_only_bound_approver_can_signal() public {
        uint256 id = _create(maj3, _maj3Inputs(), 1 ether);
        vm.prank(payee);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NotApprover.selector, id, 0));
        escrow.approve(id, 0);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NotApprover.selector, id, 7));
        escrow.approve(id, 7);
    }

    function test_after_input_cannot_be_approved() public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](2);
        ins[0] = _approval(payer);
        ins[1] = _after(uint64(block.timestamp + 1 days));
        uint256 id = _create(clientOrDeadline, ins, 1 ether);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NotApprover.selector, id, 1));
        escrow.approve(id, 1);
    }

    function test_changed_netlist_blocks_settlement_but_voluntary_exit_works() public {
        uint256 id = _create(maj3, _maj3Inputs(), 1 ether);
        cpu.mutate(maj3, hex"000000020000020000000300000300000004000004"); // now: release = a & b... different logic
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.CircuitChanged.selector, id));
        escrow.settle(id);
        vm.prank(payee);
        escrow.refundVoluntarily(id);
        assertEq(uint8(_status(id)), uint8(TapeLockEscrow.Status.Refunded));
    }

    // ------------------------------------------------------------ fees

    function test_fee_is_snapshotted_and_capped() public {
        uint256 id = _create(maj3, _maj3Inputs(), 1 ether);
        vm.prank(owner);
        escrow.setFee(100, treasury);
        vm.prank(payer);
        escrow.releaseVoluntarily(id);
        assertEq(treasury.balance, 0.005 ether); // the 0.5% agreed at creation

        vm.startPrank(owner);
        vm.expectRevert(TapeLockEscrow.FeeTooHigh.selector);
        escrow.setFee(101, treasury);
        vm.expectRevert(TapeLockEscrow.InvalidFeeRecipient.selector);
        escrow.setFee(0, address(0));
        vm.stopPrank();

        vm.prank(stranger);
        vm.expectRevert();
        escrow.setFee(0, stranger);
    }

    function test_refunds_are_fee_free() public {
        uint256 id = _create(maj3, _maj3Inputs(), 1 ether);
        vm.prank(payee);
        escrow.refundVoluntarily(id);
        assertEq(treasury.balance, 0);
        assertEq(payer.balance, 100 ether);
    }

    function test_title_and_creation_time_are_stored() public {
        vm.warp(1_800_000_000);
        uint256 id = _create(maj3, _maj3Inputs(), 1);
        assertEq(escrow.titleOf(id), "job");
        (TapeLockEscrow.Escrow memory e,) = escrow.getEscrow(id);
        assertEq(e.createdAt, 1_800_000_000);

        bytes memory long = new bytes(97);
        vm.prank(payer);
        vm.expectRevert(TapeLockEscrow.TitleTooLong.selector);
        escrow.createEscrow{value: 1}(
            payee, address(0), 1, ITapeOutProcessor(address(cpu)), uint64(maj3), _maj3Inputs(), string(long)
        );
    }

    function test_involved_pagination() public {
        for (uint256 i; i < 3; ++i) {
            _create(maj3, _maj3Inputs(), 1);
        }
        uint256[] memory page = escrow.involved(arbiter, 1, 5);
        assertEq(page.length, 2);
        assertEq(page[0], 2);
        assertEq(page[1], 3);
        assertEq(escrow.involved(arbiter, 9, 5).length, 0);
    }

    // ------------------------------------------------------------ circuit index

    function test_register_circuit_indexes_by_onchain_logic() public {
        bytes32 key = escrow.registerCircuit(ITapeOutProcessor(address(cpu)), uint64(maj3));
        assertEq(key, escrow.policyKey(keccak256(MAJ3), 3, 1));
        (ITapeOutProcessor p, uint64 id) = escrow.circuitOf(key);
        assertEq(address(p), address(cpu));
        assertEq(id, maj3);

        // an identical later tape-out does not replace the first entry
        uint256 dup = cpu.tapeout(MAJ3, 3, 1);
        escrow.registerCircuit(ITapeOutProcessor(address(cpu)), uint64(dup));
        (, id) = escrow.circuitOf(key);
        assertEq(id, maj3);

        // same bytes with a different shape is a different key
        assertTrue(escrow.policyKey(keccak256(MAJ3), 3, 2) != key);
    }

    function test_register_rejects_latched_and_foreign_circuits() public {
        uint256 latch = cpu.tapeout(WITH_LATCH, 2, 1);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.UnsupportedCircuit.selector, 2, 1, 1));
        escrow.registerCircuit(ITapeOutProcessor(address(cpu)), uint64(latch));
        MockProcessor rogue = new MockProcessor();
        rogue.tapeout(MAJ3, 3, 1);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NotACircuitProcessor.selector, address(rogue)));
        escrow.registerCircuit(ITapeOutProcessor(address(rogue)), 1);
    }

    // ------------------------------------------------------------ fuzz

    /// The settlement outcome always equals the majority function of the approval set, and value is conserved.
    function testFuzz_majority_settlement_matches_truth_table(uint8 approvals, uint96 amount) public {
        amount = uint96(bound(amount, 1, 50 ether));
        uint256 id = _create(maj3, _maj3Inputs(), amount);
        address[3] memory who = [payer, payee, arbiter];
        uint256 count;
        for (uint8 k; k < 3; ++k) {
            if ((approvals >> k) & 1 == 1) {
                vm.prank(who[k]);
                escrow.approve(id, k);
                count++;
            }
        }
        if (count >= 2) {
            escrow.settle(id);
            uint256 fee = uint256(amount) * FEE_BPS / 10_000;
            assertEq(payee.balance, amount - fee);
            assertEq(treasury.balance, fee);
        } else {
            vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NothingToSettle.selector, id));
            escrow.settle(id);
            assertEq(address(escrow).balance, amount);
        }
    }

    /// For the dispute circuit, outcome matches the policy for every signal combination and time.
    function testFuzz_dispute_policy(bool buyer, bool arbRelease, bool seller, bool arbRefund) public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](4);
        ins[0] = _approval(payer);
        ins[1] = _approval(arbiter);
        ins[2] = _approval(payee);
        ins[3] = _approval(arbiter);
        uint256 id = _create(dispute, ins, 1 ether);
        if (buyer) _sig(payer, id, 0);
        if (arbRelease) _sig(arbiter, id, 1);
        if (seller) _sig(payee, id, 2);
        if (arbRefund) _sig(arbiter, id, 3);
        bool wantRelease = buyer || arbRelease;
        bool wantRefund = !wantRelease && (seller || (arbRefund && !arbRelease));
        (bool release, bool refund) = escrow.preview(id);
        assertEq(release, wantRelease);
        assertEq(refund, wantRefund);
    }

    function _sig(address who, uint256 id, uint8 k) internal {
        vm.prank(who);
        escrow.approve(id, k);
    }
}
