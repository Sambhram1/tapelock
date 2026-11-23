// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";

/// @title TestnetProcessor
/// @notice Stand-in for a TapeOut processor on networks where TapeOut is not deployed (X Layer
/// testnet, chain 1952). Same circuit model and `eval` semantics as the mainnet processors for
/// stateless NAND circuits: signal 0 = 0, signal 1 = 1, inputs from signal 2, outputs are the last
/// `nOut` signals, bits packed LSB-first. LATCH is counted (so stateful circuits are reported and
/// `eval` reverts like mainnet) but REF is not supported. No transistors and no fee.
/// NOT a TapeOut deployment: mainnet integration is covered by the fork tests.
contract TestnetProcessor {
    struct Circuit {
        bytes netlist;
        uint32 nIn;
        uint32 nOut;
        uint32 nLatch;
        uint32 nGates;
    }

    string public constant name = "TapeLock Testnet Processor";
    uint256 public constant TAPEOUT_FEE = 0;

    mapping(uint256 => Circuit) internal circuits;
    mapping(uint256 => address) public ownerOf;
    uint256 public nextId = 1;

    event Transfer(address indexed from, address indexed to, uint256 indexed tokenId);

    function tapeout(bytes calldata netlist_, uint32 nIn, uint32 nOut) external payable returns (uint256 id) {
        require(nIn != 0 && nOut != 0, "bad shape");
        id = nextId++;
        _store(id, netlist_, nIn, nOut);
        ownerOf[id] = msg.sender;
        emit Transfer(address(0), msg.sender, id);
    }

    function _store(uint256 id, bytes calldata netlist_, uint32 nIn, uint32 nOut) internal {
        uint32 latches;
        uint32 gates;
        uint256 signals = 2 + uint256(nIn);
        for (uint256 i; i < netlist_.length;) {
            if (netlist_[i] == 0x00) {
                require(i + 7 <= netlist_.length, "truncated NAND");
                require(_u24(netlist_, i + 1) < signals && _u24(netlist_, i + 4) < signals, "forward ref");
                i += 7;
            } else if (netlist_[i] == 0x01) {
                require(i + 4 <= netlist_.length, "truncated LATCH");
                latches++;
                i += 4;
            } else {
                revert("unsupported opcode");
            }
            gates++;
            signals++;
        }
        require(gates >= nOut, "fewer gates than outputs");
        circuits[id] = Circuit(netlist_, nIn, nOut, latches, gates);
    }

    function _u24(bytes calldata b, uint256 at) private pure returns (uint256) {
        return (uint256(uint8(b[at])) << 16) | (uint256(uint8(b[at + 1])) << 8) | uint8(b[at + 2]);
    }

    function circuitInfo(uint256 id) external view returns (uint256, uint256, uint256, uint256) {
        Circuit storage c = circuits[id];
        require(c.nIn != 0, "no circuit");
        return (c.nIn, c.nOut, c.nLatch, c.nGates);
    }

    function netlist(uint256 id) external view returns (bytes memory) {
        return circuits[id].netlist;
    }

    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory out) {
        Circuit storage c = circuits[id];
        require(c.nIn != 0, "no circuit");
        require(c.nLatch == 0, "has latch: use step");
        bytes memory nl = c.netlist;
        uint256 total = 2 + c.nIn + c.nGates;
        bool[] memory sig = new bool[](total);
        sig[1] = true;
        for (uint256 k; k < c.nIn; ++k) {
            sig[2 + k] = (k / 8 < inputs.length) && (uint8(inputs[k / 8]) >> (k % 8)) & 1 == 1;
        }
        uint256 s = 2 + c.nIn;
        for (uint256 i; i < nl.length; i += 7) {
            uint256 a = (uint256(uint8(nl[i + 1])) << 16) | (uint256(uint8(nl[i + 2])) << 8) | uint8(nl[i + 3]);
            uint256 b = (uint256(uint8(nl[i + 4])) << 16) | (uint256(uint8(nl[i + 5])) << 8) | uint8(nl[i + 6]);
            require(a < s && b < s, "forward ref");
            sig[s++] = !(sig[a] && sig[b]);
        }
        out = new bytes((c.nOut + 7) / 8);
        for (uint256 k; k < c.nOut; ++k) {
            if (sig[total - c.nOut + k]) out[k / 8] |= bytes1(uint8(1 << (k % 8)));
        }
    }
}

/// @notice Stand-in for the TapeOut factory's processor registry (`isCPU`). Owner-curated.
contract TestnetFactory is Ownable {
    mapping(address => bool) public isCPU;

    constructor(address owner_) Ownable(owner_) {}

    function register(address processor) external onlyOwner {
        isCPU[processor] = true;
    }
}
