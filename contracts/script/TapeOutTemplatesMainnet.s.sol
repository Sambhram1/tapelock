// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {TapeLockEscrow} from "../src/TapeLockEscrow.sol";
import {ITapeOutFactory, ITapeOutProcessor, ITapeOutTransistors} from "../src/ITapeOut.sol";

/// Tapes out the template circuits from deployments/templates.json on an open mainnet processor
/// and registers them with the deployed escrow, so the app finds them by policy key.
/// Skips the committee template (it reuses FAB-Genisis #65) and any policy already registered.
/// Buys every NAND needed in one mint, so the BEM protocol fee is charged once.
///
///   forge script script/TapeOutTemplatesMainnet.s.sol --rpc-url xlayer --broadcast --slow --account <keystore>
contract TapeOutTemplatesMainnet is Script {
    ITapeOutFactory constant FACTORY = ITapeOutFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    /// "Stamp": open processor with transistor mint price 0.
    ITapeOutProcessor constant PROCESSOR = ITapeOutProcessor(0xCc42b53B967F341534F285010F4ffF67107B958a);
    uint256 constant NAND = 0;
    uint256 constant GATE_BYTES = 7;

    struct Template {
        string id;
        bytes netlist;
        uint32 nIn;
        uint32 nOut;
    }

    function run() external {
        require(block.chainid == 196, "not X Layer mainnet");
        require(FACTORY.isCPU(address(PROCESSOR)), "processor not registered with the factory");
        string memory root = vm.projectRoot();
        TapeLockEscrow escrow =
            TapeLockEscrow(vm.parseJsonAddress(vm.readFile(string.concat(root, "/deployments/xlayer-mainnet.json")), ".escrow"));
        require(address(escrow.factory()) == address(FACTORY), "escrow is not wired to the TapeOut factory");

        Template[] memory todo = _pending(escrow, vm.readFile(string.concat(root, "/deployments/templates.json")));
        if (todo.length == 0) {
            console.log("all templates already registered");
            return;
        }

        uint256 gates;
        for (uint256 i; i < todo.length; ++i) {
            require(todo[i].netlist.length % GATE_BYTES == 0, "template netlist is not NAND-only");
            gates += todo[i].netlist.length / GATE_BYTES;
        }

        ITapeOutTransistors transistors = ITapeOutTransistors(PROCESSOR.transistorsContract());
        uint256 tapeoutFee = PROCESSOR.TAPEOUT_FEE();

        vm.startBroadcast();
        address sender = msg.sender;
        uint256 have = transistors.balanceOf(sender, NAND);
        if (have < gates) {
            uint256 cost = transistors.mintPrice() * (gates - have) + transistors.protocolFee();
            IERC20 bem = IERC20(transistors.BEM());
            require(bem.balanceOf(sender) >= cost, "not enough BEM for transistors");
            bem.approve(address(transistors), cost);
            transistors.mint(NAND, gates - have);
        }
        require(sender.balance >= tapeoutFee * todo.length, "not enough OKB for tape-out fees");
        for (uint256 i; i < todo.length; ++i) {
            uint256 cid = PROCESSOR.tapeout{value: tapeoutFee}(todo[i].netlist, todo[i].nIn, todo[i].nOut);
            escrow.registerCircuit(PROCESSOR, uint64(cid));
            console.log("circuit", todo[i].id, cid);
        }
        vm.stopBroadcast();
    }

    function _pending(TapeLockEscrow escrow, string memory json) internal view returns (Template[] memory out) {
        uint256 n = abi.decode(vm.parseJson(json, ".circuits"), (bytes[])).length;
        out = new Template[](n);
        uint256 k;
        for (uint256 i; i < n; ++i) {
            string memory path = string.concat(".circuits[", vm.toString(i), "]");
            Template memory t = Template({
                id: vm.parseJsonString(json, string.concat(path, ".id")),
                netlist: vm.parseJsonBytes(json, string.concat(path, ".netlist")),
                nIn: uint32(vm.parseJsonUint(json, string.concat(path, ".nIn"))),
                nOut: uint32(vm.parseJsonUint(json, string.concat(path, ".nOut")))
            });
            if (keccak256(bytes(t.id)) == keccak256("committee")) continue;
            (ITapeOutProcessor registered,) = escrow.circuitOf(escrow.policyKey(keccak256(t.netlist), t.nIn, t.nOut));
            if (address(registered) != address(0)) continue;
            out[k++] = t;
        }
        assembly {
            mstore(out, k)
        }
    }
}
