// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {TapeLockEscrow} from "../src/TapeLockEscrow.sol";
import {ITapeOutFactory, ITapeOutProcessor} from "../src/ITapeOut.sol";
import {TestnetFactory, TestnetProcessor} from "../src/testnet/TestnetTapeOut.sol";

/// Deploys TapeLock to X Layer testnet (chain 1952), where TapeOut itself is not deployed:
///   1. TestnetFactory + TestnetProcessor (stand-in with mainnet eval semantics)
///   2. TapeLockEscrow pointing at that factory
///   3. tapes out and registers every template circuit from deployments/templates.json
/// Prints the web/.env.testnet values. The deployment record is written afterwards from the
/// confirmed receipts: `node script/record-testnet.mjs`.
///
///   forge script script/DeployTestnet.s.sol --rpc-url xlayer_testnet --broadcast --browser
contract DeployTestnet is Script {
    uint16 constant FEE_BPS = 50;

    function run() external {
        require(block.chainid == 1952, "not X Layer testnet");
        string memory json = vm.readFile(string.concat(vm.projectRoot(), "/deployments/templates.json"));
        uint256 n = abi.decode(vm.parseJson(json, ".circuits"), (bytes[])).length;

        vm.startBroadcast();
        address deployer = msg.sender;
        TestnetFactory factory = new TestnetFactory(deployer);
        TestnetProcessor processor = new TestnetProcessor();
        factory.register(address(processor));
        TapeLockEscrow escrow = new TapeLockEscrow(ITapeOutFactory(address(factory)), deployer, FEE_BPS, deployer);

        uint64 committeeId;
        for (uint256 i; i < n; ++i) {
            string memory path = string.concat(".circuits[", vm.toString(i), "]");
            string memory id = vm.parseJsonString(json, string.concat(path, ".id"));
            bytes memory netlist = vm.parseJsonBytes(json, string.concat(path, ".netlist"));
            uint256 nIn = vm.parseJsonUint(json, string.concat(path, ".nIn"));
            uint256 nOut = vm.parseJsonUint(json, string.concat(path, ".nOut"));
            uint64 cid = uint64(processor.tapeout(netlist, uint32(nIn), uint32(nOut)));
            escrow.registerCircuit(ITapeOutProcessor(address(processor)), cid);
            if (keccak256(bytes(id)) == keccak256("committee")) committeeId = cid;
            console.log("circuit", id, cid);
        }
        vm.stopBroadcast();
        require(committeeId != 0, "templates.json lacks the committee circuit");

        console.log("--- web/.env.testnet ---");
        console.log("VITE_NETWORK=testnet");
        console.log(string.concat("VITE_ESCROW_ADDRESS=", vm.toString(address(escrow))));
        console.log(string.concat("VITE_TAPEOUT_FACTORY=", vm.toString(address(factory))));
        console.log(string.concat("VITE_TAPEOUT_PROCESSOR=", vm.toString(address(processor))));
        console.log(
            string.concat("VITE_COMMITTEE_CIRCUIT=", vm.toString(address(processor)), ":", vm.toString(uint256(committeeId)))
        );
    }
}
