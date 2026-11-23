// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Subset of the TapeOut processor (circuit contract) interface used by TapeLock.
/// Verified against the live X Layer implementation 0x977f217887E085D298Cb3819cDAD5A0ee35F29B2.
interface ITapeOutProcessor {
    /// @return nIn input bits, nOut output bits, nLatch latch count, nGates gate count
    function circuitInfo(uint256 id) external view returns (uint256 nIn, uint256 nOut, uint256 nLatch, uint256 nGates);

    function netlist(uint256 id) external view returns (bytes memory);

    /// @notice Stateless evaluation. Inputs and outputs are packed LSB-first.
    /// Reverts with "has latch: use step" for stateful circuits and "no circuit" for unknown ids.
    function eval(uint256 id, bytes calldata inputs) external view returns (bytes memory);

    function tapeout(bytes calldata netlist, uint32 nIn, uint32 nOut) external payable returns (uint256 id);

    function TAPEOUT_FEE() external view returns (uint256);

    function transistorsContract() external view returns (address);
}

/// @notice TapeOut processor factory; `isCPU` is the registry of genuine processors.
interface ITapeOutFactory {
    function isCPU(address processor) external view returns (bool);
}

/// @notice Factory processor creation (deploy fee charged in BEM). Each processor ships its own
/// ERC-1155 transistor supply.
interface ITapeOutFactoryAdmin is ITapeOutFactory {
    function createCPU(
        string calldata name,
        string calldata symbol,
        string calldata story,
        uint256 supplyCap,
        uint256 mintPrice
    ) external returns (address);
    function deployFee() external view returns (uint256);
    function cpuCount() external view returns (uint256);
    function cpuAt(uint256 index) external view returns (address);
    /// @notice ERC-20 the deploy fee is charged in (approve the factory first).
    function bem() external view returns (address);
}

/// @notice ERC-1155 transistor supply of one processor. Token id 0 = NAND, 1 = LATCH.
/// `tapeout` burns one transistor per gate from the caller.
interface ITapeOutTransistors {
    /// @notice Charges `mintPrice * amount + protocolFee` in BEM via transferFrom (approve first).
    function mint(uint256 id, uint256 amount) external;
    function BEM() external view returns (address);
    function mintPrice() external view returns (uint256);
    function protocolFee() external view returns (uint256);
    function balanceOf(address account, uint256 id) external view returns (uint256);
}
