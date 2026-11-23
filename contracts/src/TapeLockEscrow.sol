// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ITapeOutFactory, ITapeOutProcessor} from "./ITapeOut.sol";

/// @title TapeLockEscrow
/// @notice Escrow whose settlement rule is a TapeOut circuit. Each circuit input bit is bound to
/// a signal: an approver's onchain approval, or a point in time having passed. Anyone may call
/// `settle`; the contract packs the current signals, runs the circuit with the processor's `eval`,
/// and pays out according to the outputs:
///   output 0 = 1 -> release to the payee (minus the protocol fee)
///   output 1 = 1 -> refund to the payer   (only for 2-output circuits; output 0 wins if both are set)
/// The circuit's netlist hash is pinned at creation, so a settlement always runs the logic the
/// parties agreed to. Either party may also give up its side voluntarily (payer releases,
/// payee refunds), which resolves any deadlock without trusting a third party.
contract TapeLockEscrow is ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    enum InputKind {
        Approval, // bit = approver has approved and not revoked
        After // bit = block.timestamp >= at
    }

    enum Status {
        None,
        Open,
        Released,
        Refunded
    }

    struct Input {
        InputKind kind;
        address approver; // Approval only
        uint64 at; // After only
    }

    struct Escrow {
        address payer;
        Status status;
        uint8 nIn;
        uint8 nOut;
        uint16 feeBps; // snapshot at creation; later fee changes never affect existing escrows
        uint40 createdAt;
        address payee;
        uint32 approvals; // bit k set = Approval input k is currently approved
        address token; // address(0) = native OKB
        ITapeOutProcessor processor;
        uint64 circuitId;
        uint256 amount;
        bytes32 netlistHash;
    }

    uint256 public constant MAX_INPUTS = 32;
    uint256 public constant MAX_FEE_BPS = 100; // 1%
    /// @dev Gas forwarded to `eval`. Bounds settlement cost and is checked by a trial eval at creation.
    uint256 public constant EVAL_GAS = 3_000_000;
    uint256 public constant MAX_TITLE_BYTES = 96;

    ITapeOutFactory public immutable factory;
    uint16 public feeBps;
    address public feeRecipient;
    uint256 public escrowCount;

    mapping(uint256 => Escrow) private _escrows;
    mapping(uint256 => Input[]) private _inputs;
    /// @notice Short human description shown in UIs (e.g. "Logo design, milestone 2").
    mapping(uint256 => string) public titleOf;
    mapping(address => uint256[]) private _involved;
    /// @notice Payouts that could not be pushed (rejecting receiver, blocklisted token holder).
    mapping(address token => mapping(address account => uint256)) public claimable;

    struct CircuitRef {
        ITapeOutProcessor processor;
        uint64 id;
    }

    /// @notice Public index of taped-out policy circuits, keyed by `policyKey`. Lets any app reuse an
    /// existing circuit for the same logic instead of paying for another tape-out.
    mapping(bytes32 key => CircuitRef) public circuitOf;

    event EscrowCreated(
        uint256 indexed id,
        address indexed payer,
        address indexed payee,
        address token,
        uint256 amount,
        address processor,
        uint64 circuitId,
        string title
    );
    event Approved(uint256 indexed id, uint8 indexed input, address indexed approver);
    event Revoked(uint256 indexed id, uint8 indexed input, address indexed approver);
    event Released(uint256 indexed id, address indexed by, uint256 toPayee, uint256 fee, bool voluntary);
    event Refunded(uint256 indexed id, address indexed by, uint256 amount, bool voluntary);
    event PayoutDeferred(address indexed token, address indexed account, uint256 amount);
    event Claimed(address indexed token, address indexed account, uint256 amount);
    event FeeUpdated(uint16 feeBps, address recipient);
    event CircuitRegistered(bytes32 indexed key, address indexed processor, uint64 id);

    error NotACircuitProcessor(address processor);
    error UnsupportedCircuit(uint256 nIn, uint256 nOut, uint256 nLatch);
    error InputCountMismatch(uint256 circuitInputs, uint256 given);
    error InvalidInput(uint256 index);
    error InvalidAmount();
    error InvalidPayee();
    error EscrowNotOpen(uint256 id);
    error NotApprover(uint256 id, uint8 input);
    error CircuitChanged(uint256 id);
    error EvalFailed(bytes reason);
    error NothingToSettle(uint256 id);
    error NotParty();
    error FeeTooHigh();
    error InvalidFeeRecipient();
    error NothingToClaim();
    error TitleTooLong();

    constructor(ITapeOutFactory factory_, address owner_, uint16 feeBps_, address feeRecipient_) Ownable(owner_) {
        factory = factory_;
        _setFee(feeBps_, feeRecipient_);
    }

    // ---------------------------------------------------------------- create

    /// @param token address(0) for native OKB (send `amount` as msg.value), otherwise an ERC-20
    ///        that this contract may pull `amount` of. For fee-on-transfer tokens the escrowed
    ///        amount is what actually arrived.
    function createEscrow(
        address payee,
        address token,
        uint256 amount,
        ITapeOutProcessor processor,
        uint64 circuitId,
        Input[] calldata inputs,
        string calldata title
    ) external payable nonReentrant returns (uint256 id) {
        if (payee == address(0)) revert InvalidPayee();
        if (amount == 0) revert InvalidAmount();
        if (bytes(title).length > MAX_TITLE_BYTES) revert TitleTooLong();
        (bytes32 netlistHash, uint8 nOut) = _checkCircuit(processor, circuitId, inputs);

        id = ++escrowCount;
        Escrow storage e = _escrows[id];
        e.payer = msg.sender;
        e.status = Status.Open;
        e.nIn = uint8(inputs.length);
        e.nOut = nOut;
        e.feeBps = feeBps;
        e.payee = payee;
        e.token = token;
        e.processor = processor;
        e.circuitId = circuitId;
        e.netlistHash = netlistHash;
        e.createdAt = uint40(block.timestamp);
        if (bytes(title).length != 0) titleOf[id] = title;
        e.amount = _pull(token, amount);

        _storeInputs(id, payee, inputs);
        emit EscrowCreated(id, msg.sender, payee, token, e.amount, address(processor), circuitId, title);
    }

    function _pull(address token, uint256 amount) private returns (uint256 received) {
        if (token == address(0)) {
            if (msg.value != amount) revert InvalidAmount();
            return amount;
        }
        if (msg.value != 0) revert InvalidAmount();
        uint256 before = IERC20(token).balanceOf(address(this));
        IERC20(token).safeTransferFrom(msg.sender, address(this), amount);
        received = IERC20(token).balanceOf(address(this)) - before;
        if (received == 0) revert InvalidAmount();
    }

    function _storeInputs(uint256 id, address payee, Input[] calldata inputs) private {
        Input[] storage stored = _inputs[id];
        _involved[msg.sender].push(id);
        if (payee != msg.sender) _involved[payee].push(id);
        for (uint256 k; k < inputs.length; ++k) {
            stored.push(inputs[k]);
            address a = inputs[k].approver;
            if (inputs[k].kind == InputKind.Approval && a != msg.sender && a != payee && !_seenEarlier(inputs, k)) {
                _involved[a].push(id);
            }
        }
    }

    function _checkCircuit(ITapeOutProcessor processor, uint64 circuitId, Input[] calldata inputs)
        internal
        view
        returns (bytes32 netlistHash, uint8 nOut_)
    {
        (uint256 nIn, uint256 nOut) = _circuitShape(processor, circuitId);
        if (inputs.length != nIn) revert InputCountMismatch(nIn, inputs.length);
        for (uint256 k; k < inputs.length; ++k) {
            Input calldata inp = inputs[k];
            bool ok = inp.kind == InputKind.Approval
                ? inp.approver != address(0) && inp.at == 0
                : inp.approver == address(0) && inp.at != 0;
            if (!ok) revert InvalidInput(k);
        }
        // Trial run: proves the circuit is stateless and evaluates within EVAL_GAS.
        _eval(processor, circuitId, 0, nIn);
        netlistHash = keccak256(processor.netlist(circuitId));
        nOut_ = uint8(nOut);
    }

    /// @dev Genuine processor, stateless, 1..MAX_INPUTS inputs, 1 or 2 outputs.
    function _circuitShape(ITapeOutProcessor processor, uint64 circuitId)
        private
        view
        returns (uint256 nIn, uint256 nOut)
    {
        if (!factory.isCPU(address(processor))) revert NotACircuitProcessor(address(processor));
        uint256 nLatch;
        (nIn, nOut, nLatch,) = processor.circuitInfo(circuitId);
        if (nIn == 0 || nIn > MAX_INPUTS || (nOut != 1 && nOut != 2) || nLatch != 0) {
            revert UnsupportedCircuit(nIn, nOut, nLatch);
        }
    }

    function _seenEarlier(Input[] calldata inputs, uint256 k) private pure returns (bool) {
        for (uint256 j; j < k; ++j) {
            if (inputs[j].kind == InputKind.Approval && inputs[j].approver == inputs[k].approver) return true;
        }
        return false;
    }

    // ---------------------------------------------------------------- signals

    function approve(uint256 id, uint8 input) external {
        Escrow storage e = _open(id);
        _requireApprover(id, input);
        e.approvals |= uint32(1) << input;
        emit Approved(id, input, msg.sender);
    }

    function revoke(uint256 id, uint8 input) external {
        Escrow storage e = _open(id);
        _requireApprover(id, input);
        e.approvals &= ~(uint32(1) << input);
        emit Revoked(id, input, msg.sender);
    }

    function _requireApprover(uint256 id, uint8 input) private view {
        Input[] storage ins = _inputs[id];
        if (input >= ins.length || ins[input].kind != InputKind.Approval || ins[input].approver != msg.sender) {
            revert NotApprover(id, input);
        }
    }

    /// @notice Current circuit input bits, LSB = input 0.
    function inputBits(uint256 id) public view returns (uint32 bits) {
        Escrow storage e = _escrows[id];
        Input[] storage ins = _inputs[id];
        bits = e.approvals;
        for (uint256 k; k < ins.length; ++k) {
            if (ins[k].kind == InputKind.After && block.timestamp >= ins[k].at) bits |= uint32(1 << k);
        }
    }

    // ---------------------------------------------------------------- settle

    /// @notice What `settle` would do right now (also usable to show the outcome in a UI).
    function preview(uint256 id) public view returns (bool release, bool refund) {
        Escrow storage e = _open(id);
        if (keccak256(e.processor.netlist(e.circuitId)) != e.netlistHash) revert CircuitChanged(id);
        uint8 out = _eval(e.processor, e.circuitId, inputBits(id), e.nIn);
        release = out & 1 == 1;
        refund = !release && e.nOut == 2 && (out >> 1) & 1 == 1;
    }

    function settle(uint256 id) external nonReentrant {
        (bool release, bool refund) = preview(id);
        if (release) _release(id, false);
        else if (refund) _refund(id, false);
        else revert NothingToSettle(id);
    }

    /// @notice The payer may always release early; this can only benefit the payee.
    function releaseVoluntarily(uint256 id) external nonReentrant {
        if (msg.sender != _open(id).payer) revert NotParty();
        _release(id, true);
    }

    /// @notice The payee may always refund; this can only benefit the payer.
    function refundVoluntarily(uint256 id) external nonReentrant {
        if (msg.sender != _open(id).payee) revert NotParty();
        _refund(id, true);
    }

    function _release(uint256 id, bool voluntary) private {
        Escrow storage e = _escrows[id];
        e.status = Status.Released;
        uint256 fee = e.amount * e.feeBps / 10_000;
        uint256 net = e.amount - fee;
        emit Released(id, msg.sender, net, fee, voluntary);
        _pay(e.token, e.payee, net);
        if (fee != 0) _pay(e.token, feeRecipient, fee);
    }

    function _refund(uint256 id, bool voluntary) private {
        Escrow storage e = _escrows[id];
        e.status = Status.Refunded;
        emit Refunded(id, msg.sender, e.amount, voluntary);
        _pay(e.token, e.payer, e.amount);
    }

    function _eval(ITapeOutProcessor processor, uint64 circuitId, uint32 bits, uint256 nIn)
        private
        view
        returns (uint8 out)
    {
        bytes memory packed = new bytes((nIn + 7) / 8);
        for (uint256 i; i < packed.length; ++i) {
            packed[i] = bytes1(uint8(bits >> (8 * i)));
        }
        (bool ok, bytes memory ret) =
            address(processor).staticcall{gas: EVAL_GAS}(abi.encodeCall(ITapeOutProcessor.eval, (circuitId, packed)));
        if (!ok) revert EvalFailed(ret);
        bytes memory outputs = abi.decode(ret, (bytes));
        if (outputs.length == 0) revert EvalFailed(ret);
        out = uint8(outputs[0]);
    }

    // ---------------------------------------------------------------- payouts

    /// @dev Push the payout; if the receiver cannot accept it, keep it claimable instead of
    /// blocking settlement for everyone.
    function _pay(address token, address to, uint256 amount) private {
        bool ok;
        if (token == address(0)) (ok,) = to.call{value: amount}("");
        else ok = IERC20(token).trySafeTransfer(to, amount);
        if (!ok) {
            claimable[token][to] += amount;
            emit PayoutDeferred(token, to, amount);
        }
    }

    function claim(address token) external nonReentrant {
        uint256 amount = claimable[token][msg.sender];
        if (amount == 0) revert NothingToClaim();
        claimable[token][msg.sender] = 0;
        emit Claimed(token, msg.sender, amount);
        if (token == address(0)) {
            (bool ok,) = msg.sender.call{value: amount}("");
            require(ok, "native transfer failed");
        } else {
            IERC20(token).safeTransfer(msg.sender, amount);
        }
    }

    // ---------------------------------------------------------------- circuit index

    function policyKey(bytes32 netlistHash, uint256 nIn, uint256 nOut) public pure returns (bytes32) {
        return keccak256(abi.encode(netlistHash, nIn, nOut));
    }

    /// @notice Index a stateless 1- or 2-output circuit of a genuine processor. The key is derived
    /// from what is onchain, so entries cannot be spoofed; the first registration of a key wins.
    function registerCircuit(ITapeOutProcessor processor, uint64 circuitId) external returns (bytes32 key) {
        (uint256 nIn, uint256 nOut) = _circuitShape(processor, circuitId);
        key = policyKey(keccak256(processor.netlist(circuitId)), nIn, nOut);
        if (address(circuitOf[key].processor) == address(0)) {
            circuitOf[key] = CircuitRef(processor, circuitId);
            emit CircuitRegistered(key, address(processor), circuitId);
        }
    }

    // ---------------------------------------------------------------- views

    function getEscrow(uint256 id) external view returns (Escrow memory e, Input[] memory inputs) {
        return (_escrows[id], _inputs[id]);
    }

    function involvedCount(address account) external view returns (uint256) {
        return _involved[account].length;
    }

    /// @notice Escrow ids where `account` is payer, payee or an approver, oldest first.
    function involved(address account, uint256 offset, uint256 limit) external view returns (uint256[] memory ids) {
        uint256[] storage all = _involved[account];
        if (offset >= all.length) return ids;
        uint256 end = offset + limit > all.length ? all.length : offset + limit;
        ids = new uint256[](end - offset);
        for (uint256 i = offset; i < end; ++i) {
            ids[i - offset] = all[i];
        }
    }

    function _open(uint256 id) private view returns (Escrow storage e) {
        e = _escrows[id];
        if (e.status != Status.Open) revert EscrowNotOpen(id);
    }

    // ---------------------------------------------------------------- admin

    function setFee(uint16 feeBps_, address recipient) external onlyOwner {
        _setFee(feeBps_, recipient);
    }

    function _setFee(uint16 feeBps_, address recipient) private {
        if (feeBps_ > MAX_FEE_BPS) revert FeeTooHigh();
        // Required even at 0 bps: open escrows keep their fee snapshot and pay the current recipient.
        if (recipient == address(0)) revert InvalidFeeRecipient();
        feeBps = feeBps_;
        feeRecipient = recipient;
        emit FeeUpdated(feeBps_, recipient);
    }
}
