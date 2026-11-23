import { parseAbi } from 'viem';

// Interfaces read from the live X Layer implementations (see contracts/src/ITapeOut.sol).
export const processorAbi = parseAbi([
  'function name() view returns (string)',
  'function nextId() view returns (uint256)',
  'function circuitInfo(uint256 id) view returns (uint256 nIn, uint256 nOut, uint256 nLatch, uint256 nGates)',
  'function netlist(uint256 id) view returns (bytes)',
  'function eval(uint256 id, bytes inputs) view returns (bytes)',
  'function tapeout(bytes netlist, uint32 nIn, uint32 nOut) payable returns (uint256 id)',
  'function TAPEOUT_FEE() view returns (uint256)',
  'function transistorsContract() view returns (address)',
  'function ownerOf(uint256 id) view returns (address)',
  'event Transfer(address indexed from, address indexed to, uint256 indexed tokenId)',
]);

export const transistorsAbi = parseAbi([
  'function mint(uint256 id, uint256 amount)',
  'function mintPrice() view returns (uint256)',
  'function protocolFee() view returns (uint256)',
  'function balanceOf(address account, uint256 id) view returns (uint256)',
  'function minted() view returns (uint256)',
  'function supplyCap() view returns (uint256)',
  'function BEM() view returns (address)',
]);

export const factoryAbi = parseAbi([
  'function isCPU(address) view returns (bool)',
  'function createCPU(string name, string symbol, string story, uint256 supplyCap, uint256 mintPrice) returns (address)',
  'function deployFee() view returns (uint256)',
  'function cpuCount() view returns (uint256)',
  'function cpuAt(uint256) view returns (address)',
  'function bem() view returns (address)',
]);

export const erc20Abi = parseAbi([
  'function symbol() view returns (string)',
  'function decimals() view returns (uint8)',
  'function balanceOf(address) view returns (uint256)',
  'function allowance(address owner, address spender) view returns (uint256)',
  'function approve(address spender, uint256 amount) returns (bool)',
]);
