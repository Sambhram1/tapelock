// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TapeLockEscrow} from "../src/TapeLockEscrow.sol";
import {ITapeOutFactory, ITapeOutFactoryAdmin, ITapeOutProcessor, ITapeOutTransistors} from "../src/ITapeOut.sol";

/// Runs against a fork of X Layer mainnet with the real TapeOut factory and processors.
/// Skipped unless FORK_XLAYER=1 (needs network): `FORK_XLAYER=1 forge test --match-path test/*.fork.t.sol`
contract TapeLockEscrowForkTest is Test {
    ITapeOutFactory constant FACTORY = ITapeOutFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    ITapeOutProcessor constant FAB_GENESIS = ITapeOutProcessor(0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6);
    ITapeOutProcessor constant STAMP = ITapeOutProcessor(0xCc42b53B967F341534F285010F4ffF67107B958a); // mintPrice 0
    uint64 constant LIVE_MAJ3 = 65; // 3-input majority taped out by a third party
    uint64 constant LIVE_LATCHED = 1000; // has 22 latches
    // release = buyer | arbiterRelease ; refund = seller | (arbiterRefund & !arbiterRelease)
    bytes constant DISPUTE =
        hex"00000002000002000000030000030000000600000700000005000007000000040000040000000900000a000000060000070000000900000a";

    TapeLockEscrow escrow;
    address payer = makeAddr("payer");
    address payee = makeAddr("payee");
    address arbiter = makeAddr("arbiter");
    address treasury = makeAddr("treasury");

    function setUp() public {
        if (!vm.envOr("FORK_XLAYER", false)) vm.skip(true);
        vm.createSelectFork(vm.rpcUrl("xlayer"));
        assertEq(block.chainid, 196);
        escrow = new TapeLockEscrow(FACTORY, address(this), 50, treasury);
        vm.deal(payer, 10 ether);
    }

    /// Tape-out mints the circuit NFT to the caller.
    function onERC721Received(address, address, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC721Received.selector;
    }

    /// Transistor mint is an ERC-1155 safe mint.
    function onERC1155Received(address, address, uint256, uint256, bytes calldata) external pure returns (bytes4) {
        return this.onERC1155Received.selector;
    }

    function _approval(address who) internal pure returns (TapeLockEscrow.Input memory) {
        return TapeLockEscrow.Input(TapeLockEscrow.InputKind.Approval, who, 0);
    }

    function test_live_majority_circuit_gates_release() public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](3);
        ins[0] = _approval(payer);
        ins[1] = _approval(payee);
        ins[2] = _approval(arbiter);
        vm.prank(payer);
        uint256 id =
            escrow.createEscrow{value: 1 ether}(payee, address(0), 1 ether, FAB_GENESIS, LIVE_MAJ3, ins, "fork");

        vm.prank(payee);
        escrow.approve(id, 1);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NothingToSettle.selector, id));
        escrow.settle(id);

        vm.prank(arbiter);
        escrow.approve(id, 2);
        uint256 gasBefore = gasleft();
        escrow.settle(id);
        emit log_named_uint("settle gas (live eval, 6-gate circuit)", gasBefore - gasleft());
        assertEq(payee.balance, 0.995 ether);
    }

    function test_rejects_live_latched_circuit() public {
        (uint256 nIn,,,) = FAB_GENESIS.circuitInfo(LIVE_LATCHED);
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](nIn);
        for (uint256 k; k < nIn; ++k) {
            ins[k] = _approval(payer);
        }
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.UnsupportedCircuit.selector, 10, 13, 22));
        escrow.createEscrow{value: 1}(payee, address(0), 1, FAB_GENESIS, LIVE_LATCHED, ins, "");
    }

    function test_rejects_non_tapeout_processor() public {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](1);
        ins[0] = _approval(payer);
        vm.prank(payer);
        vm.expectRevert(abi.encodeWithSelector(TapeLockEscrow.NotACircuitProcessor.selector, address(0xBEEF)));
        escrow.createEscrow{value: 1}(payee, address(0), 1, ITapeOutProcessor(address(0xBEEF)), 1, ins, "");
    }

    /// Route A: deploy our own processor (deploy fee is paid in BEM), then tape out on it.
    function test_own_processor_tapeout_and_settle_all_rows() public {
        ITapeOutFactoryAdmin admin = ITapeOutFactoryAdmin(address(FACTORY));
        IERC20 bem = IERC20(admin.bem());
        deal(address(bem), address(this), admin.deployFee());
        bem.approve(address(admin), admin.deployFee());
        uint256 before = admin.cpuCount();
        admin.createCPU("TapeLock", "TLOCK", "Escrow policy circuits", 1_000_000, 0);
        ITapeOutProcessor cpu = ITapeOutProcessor(admin.cpuAt(before));
        assertTrue(FACTORY.isCPU(address(cpu)));
        assertEq(bem.balanceOf(address(this)), 0, "deploy fee charged in BEM");
        _settleAllRows(cpu, _tapeOut(cpu, DISPUTE, 4, 2));
    }

    /// Route B: tape out on an existing open processor with free transistor minting (no BEM needed).
    function test_open_processor_tapeout_and_settle_all_rows() public {
        uint64 cid = _tapeOut(STAMP, DISPUTE, 4, 2);
        bytes32 key = escrow.registerCircuit(STAMP, cid);
        assertEq(key, escrow.policyKey(keccak256(DISPUTE), 4, 2));
        _settleAllRows(STAMP, cid);
    }

    function _tapeOut(ITapeOutProcessor cpu, bytes memory netlist, uint32 nIn, uint32 nOut)
        internal
        returns (uint64 cid)
    {
        vm.deal(address(this), 1 ether);
        ITapeOutTransistors t = ITapeOutTransistors(cpu.transistorsContract());
        uint256 nands = netlist.length / 7;
        // Transistors are paid in BEM (price per transistor + a flat protocol fee); tape-out itself in OKB.
        IERC20 bem = IERC20(t.BEM());
        uint256 cost = t.mintPrice() * nands + t.protocolFee();
        deal(address(bem), address(this), bem.balanceOf(address(this)) + cost);
        bem.approve(address(t), cost);
        t.mint(0, nands);
        assertEq(t.balanceOf(address(this), 0), nands);
        cid = uint64(cpu.tapeout{value: cpu.TAPEOUT_FEE()}(netlist, nIn, nOut));
        assertEq(keccak256(cpu.netlist(cid)), keccak256(netlist));
        assertEq(t.balanceOf(address(this), 0), 0, "tapeout burns one NAND per gate");
        emit log_named_address("processor", address(cpu));
        emit log_named_uint("circuit id", cid);
    }

    /// Drives all 16 signal combinations of the dispute policy through real onchain eval.
    function _settleAllRows(ITapeOutProcessor cpu, uint64 cid) internal {
        TapeLockEscrow.Input[] memory ins = new TapeLockEscrow.Input[](4);
        ins[0] = _approval(payer);
        ins[1] = _approval(arbiter);
        ins[2] = _approval(payee);
        ins[3] = _approval(arbiter);

        for (uint8 row; row < 16; ++row) {
            vm.prank(payer);
            uint256 id =
                escrow.createEscrow{value: 0.01 ether}(payee, address(0), 0.01 ether, cpu, uint64(cid), ins, "");
            address[4] memory who = [payer, arbiter, payee, arbiter];
            for (uint8 k; k < 4; ++k) {
                if ((row >> k) & 1 == 1) {
                    vm.prank(who[k]);
                    escrow.approve(id, k);
                }
            }
            bool buyer = row & 1 != 0;
            bool arbRelease = row & 2 != 0;
            bool seller = row & 4 != 0;
            bool arbRefund = row & 8 != 0;
            bool wantRelease = buyer || arbRelease;
            bool wantRefund = !wantRelease && (seller || (arbRefund && !arbRelease));
            (bool release, bool refund) = escrow.preview(id);
            assertEq(release, wantRelease, "release");
            assertEq(refund, wantRefund, "refund");
            if (release || refund) {
                escrow.settle(id);
                (TapeLockEscrow.Escrow memory e,) = escrow.getEscrow(id);
                assertEq(
                    uint8(e.status), uint8(release ? TapeLockEscrow.Status.Released : TapeLockEscrow.Status.Refunded)
                );
            }
        }
    }
}
