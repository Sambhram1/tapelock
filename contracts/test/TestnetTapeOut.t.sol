// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Test} from "forge-std/Test.sol";
import {TestnetFactory, TestnetProcessor} from "../src/testnet/TestnetTapeOut.sol";
import {ITapeOutProcessor} from "../src/ITapeOut.sol";

contract TestnetTapeOutTest is Test {
    TestnetProcessor p = new TestnetProcessor();

    function test_rejects_malformed_netlists() public {
        vm.expectRevert("truncated NAND");
        p.tapeout(hex"00000002000003000000", 2, 1);
        vm.expectRevert("forward ref");
        p.tapeout(hex"00000002000005", 2, 1); // signal 5 does not exist yet
        vm.expectRevert("unsupported opcode");
        p.tapeout(hex"02", 2, 1);
        vm.expectRevert("fewer gates than outputs");
        p.tapeout(hex"00000002000003", 2, 2);
        vm.expectRevert("bad shape");
        p.tapeout(hex"00000002000003", 0, 1);
    }

    function test_mints_ownership_and_reports_shape() public {
        uint256 id = p.tapeout(hex"000000020000030000000400000400000005000005", 2, 1);
        assertEq(p.ownerOf(id), address(this));
        (uint256 nIn, uint256 nOut, uint256 nLatch, uint256 nGates) = p.circuitInfo(id);
        assertEq(abi.encode(nIn, nOut, nLatch, nGates), abi.encode(2, 1, 0, 3));
        assertEq(p.eval(id, hex"03"), hex"00"); // NAND(1,1)
    }

    function test_factory_registration_is_owner_only() public {
        TestnetFactory f = new TestnetFactory(address(this));
        vm.prank(address(0xBAD));
        vm.expectRevert();
        f.register(address(p));
        f.register(address(p));
        assertTrue(f.isCPU(address(p)));
    }
}

/// The testnet stand-in must compute exactly what real TapeOut processors compute.
/// `FORK_XLAYER=1 forge test --match-contract TestnetEquivalence`
contract TestnetEquivalenceForkTest is Test {
    ITapeOutProcessor constant FAB_GENESIS = ITapeOutProcessor(0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6);

    function setUp() public {
        if (!vm.envOr("FORK_XLAYER", false)) vm.skip(true);
        vm.createSelectFork(vm.rpcUrl("xlayer"));
    }

    function test_matches_live_circuits_on_every_input() public {
        TestnetProcessor stand = new TestnetProcessor();
        uint64[6] memory live = [uint64(1), 3, 5, 65, 500, 3000];
        for (uint256 c; c < live.length; ++c) {
            (uint256 nIn, uint256 nOut, uint256 nLatch,) = FAB_GENESIS.circuitInfo(live[c]);
            assertEq(nLatch, 0);
            uint256 id = stand.tapeout(FAB_GENESIS.netlist(live[c]), uint32(nIn), uint32(nOut));
            uint256 rows = nIn > 10 ? 1024 : 1 << nIn;
            for (uint256 r; r < rows; ++r) {
                uint256 x = nIn > 10 ? uint256(keccak256(abi.encode(c, r))) : r;
                bytes memory input = new bytes((nIn + 7) / 8);
                for (uint256 i; i < input.length; ++i) {
                    input[i] = bytes1(uint8(x >> (8 * i)));
                }
                assertEq(stand.eval(id, input), FAB_GENESIS.eval(live[c], input), "eval mismatch");
            }
        }
    }
}
