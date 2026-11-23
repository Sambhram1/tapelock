// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {TestnetFactory, TestnetProcessor} from "../../src/testnet/TestnetTapeOut.sol";

/// @dev The testnet processor plus `mutate`, to simulate a netlist changing after an escrow was created.
contract MockProcessor is TestnetProcessor {
    function mutate(uint256 id, bytes calldata netlist_) external {
        Circuit storage c = circuits[id];
        _store(id, netlist_, c.nIn, c.nOut);
    }
}

contract MockFactory is TestnetFactory {
    constructor() TestnetFactory(msg.sender) {}
}

contract MockToken is ERC20 {
    constructor() ERC20("Mock USD", "mUSD") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev Burns 1% of every transfer.
contract FeeOnTransferToken is ERC20 {
    constructor() ERC20("Tax", "TAX") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from != address(0) && to != address(0)) {
            uint256 burn = value / 100;
            super._update(from, address(0), burn);
            value -= burn;
        }
        super._update(from, to, value);
    }
}

/// @dev Token that refuses transfers to blocked accounts (like USDT's blocklist).
contract BlocklistToken is ERC20 {
    mapping(address => bool) public blocked;

    constructor() ERC20("Block", "BLK") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setBlocked(address a, bool b) external {
        blocked[a] = b;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!blocked[to], "blocked");
        super._update(from, to, value);
    }
}

/// @dev A receiver that rejects native transfers, or tries to re-enter the escrow.
contract HostileReceiver {
    enum Mode {
        Reject,
        Reenter
    }

    Mode public mode;
    address public target;
    bytes public payload;
    bool public reentered;

    function configure(Mode m, address t, bytes calldata p) external {
        mode = m;
        target = t;
        payload = p;
    }

    function call(address t, bytes calldata data) external returns (bytes memory) {
        (bool ok, bytes memory ret) = t.call(data);
        require(ok, "call failed");
        return ret;
    }

    receive() external payable {
        if (mode == Mode.Reject) revert("no thanks");
        (bool ok,) = target.call(payload);
        reentered = ok;
        require(ok, "reentry blocked");
    }
}
