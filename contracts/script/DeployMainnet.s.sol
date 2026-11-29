// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Script, console} from "forge-std/Script.sol";
import {TapeLockEscrow} from "../src/TapeLockEscrow.sol";
import {ITapeOutFactory, ITapeOutProcessor} from "../src/ITapeOut.sol";

/// Deploys TapeLockEscrow on X Layer mainnet (chain 196) against the live TapeOut factory, and
/// registers the community majority circuit FAB-Genisis #65 (used by the committee template).
/// Needs only OKB for gas. Template circuits that need BEM are taped out later from the app's
/// setup page.
///
///   forge script script/DeployMainnet.s.sol --rpc-url xlayer --broadcast --browser --slow
///   node script/record-mainnet.mjs
contract DeployMainnet is Script {
    ITapeOutFactory constant FACTORY = ITapeOutFactory(0x1f09DAeFA827f02CBb40967cc91b259763760761);
    ITapeOutProcessor constant FAB_GENESIS = ITapeOutProcessor(0x87BFCa3494Aa228fF589ab9B642143A5e8c8F9a6);
    uint64 constant COMMITTEE_CIRCUIT = 65;
    uint16 constant FEE_BPS = 50; // 0.5% on releases

    function run() external {
        require(block.chainid == 196, "not X Layer mainnet");
        require(FACTORY.isCPU(address(FAB_GENESIS)), "FAB-Genisis not a registered processor");

        vm.startBroadcast();
        address deployer = msg.sender;
        TapeLockEscrow escrow = new TapeLockEscrow(FACTORY, deployer, FEE_BPS, deployer);
        bytes32 key = escrow.registerCircuit(FAB_GENESIS, COMMITTEE_CIRCUIT);
        vm.stopBroadcast();

        console.log("TapeLockEscrow", address(escrow));
        console.log("owner / fee recipient", deployer);
        console.log("committee circuit key");
        console.logBytes32(key);
        console.log("--- web/.env.production ---");
        console.log("VITE_NETWORK=mainnet");
        console.log(string.concat("VITE_ESCROW_ADDRESS=", vm.toString(address(escrow))));
    }
}
