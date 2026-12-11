// SPDX-License-Identifier: Apache-2.0
// Minimal mock of the ChallengeSponsor policy for local tests. It mirrors
// the rules that the preflight engine reads: exactly one call, to the
// allowed target, with the allowed selector, zero value, gas limit at or
// below the cap, and a per-sender budget. It does not reproduce the real
// contract's vault, operator, or pause logic; those are read live from
// Atlantic instead.
// The real ChallengeSponsor is in the starter kit (Apache-2.0, code-tsao).
pragma solidity ^0.8.20;

interface ISponsor {
    function willPay(
        uint256 chainId,
        address sender,
        uint64 nonce,
        uint64 gasLimit,
        uint256 maxFeePerGas,
        uint256 effectivePriorityFeePerGas,
        Call[] calldata calls,
        bytes calldata payerData
    ) external returns (bool);

    struct Call {
        address to;
        uint256 value;
        bytes data;
    }
}

contract MockChallengeSponsor {
    enum Decision {
        Approved,
        Paused,
        WrongChain,
        SenderMismatch,
        NotSingleCall,
        WrongTarget,
        NonZeroValue,
        WrongSelector,
        GasLimitTooHigh,
        InsufficientBudget
    }

    address public allowedTarget;
    bytes4 public allowedSelector;
    uint64 public maxGasLimitPerTx;
    mapping(address => uint256) public remainingBudgetWei;
    mapping(address => bool) public granted;
    bool public paused;

    event QuotaReserved(address indexed sender, uint64 indexed nonce, uint256 reservedWei, uint256 remainingWei);

    constructor(address target_, bytes4 selector_, uint64 cap_) {
        allowedTarget = target_;
        allowedSelector = selector_;
        maxGasLimitPerTx = cap_;
    }

    function grant(address sender, uint256 budget) external {
        remainingBudgetWei[sender] = budget;
        granted[sender] = true;
    }

    function checkPayment(
        uint256 chainId,
        address sender,
        uint64 nonce,
        uint64 gasLimit,
        uint256 maxFeePerGas,
        uint256,
        ISponsor.Call[] calldata calls,
        bytes calldata
    ) external view returns (Decision decision, uint256 reserveWei, uint256 remainingWei) {
        if (paused) return (Decision.Paused, 0, remainingBudgetWei[sender]);
        if (chainId != 688689) return (Decision.WrongChain, 0, remainingBudgetWei[sender]);
        if (calls.length != 1) return (Decision.NotSingleCall, 0, remainingBudgetWei[sender]);
        if (calls[0].to != allowedTarget) return (Decision.WrongTarget, 0, remainingBudgetWei[sender]);
        if (calls[0].value != 0) return (Decision.NonZeroValue, 0, remainingBudgetWei[sender]);
        if (bytes4(calls[0].data) != allowedSelector) return (Decision.WrongSelector, 0, remainingBudgetWei[sender]);
        if (gasLimit > maxGasLimitPerTx) return (Decision.GasLimitTooHigh, 0, remainingBudgetWei[sender]);
        uint256 reserve = uint256(gasLimit) * maxFeePerGas;
        if (reserve > remainingBudgetWei[sender]) return (Decision.InsufficientBudget, 0, remainingBudgetWei[sender]);
        // Real contract returns the available budget BEFORE the reservation.
        return (Decision.Approved, reserve, remainingBudgetWei[sender]);
    }

    function willPay(
        uint256 chainId,
        address sender,
        uint64 nonce,
        uint64 gasLimit,
        uint256 maxFeePerGas,
        uint256 effectivePriorityFeePerGas,
        ISponsor.Call[] calldata calls,
        bytes calldata payerData
    ) external returns (bool) {
        require(msg.sender == sender, "sender mismatch");
        (Decision d, uint256 reserve, uint256 remaining) = this.checkPayment(
            chainId, sender, nonce, gasLimit, maxFeePerGas, effectivePriorityFeePerGas, calls, payerData
        );
        if (d != Decision.Approved) return false;
        remainingBudgetWei[sender] = remaining - reserve;
        emit QuotaReserved(sender, nonce, reserve, remaining - reserve);
        return true;
    }
}
