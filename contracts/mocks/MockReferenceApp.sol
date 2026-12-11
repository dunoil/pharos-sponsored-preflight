// SPDX-License-Identifier: MIT
// Mock of ReferenceApp for local Foundry tests. Mirrors the real contract
// behaviour: run(n) returns n for n > 0 and reverts with ZeroInput() for 0.
// The real ReferenceApp is in the starter kit (MIT, code-tsao).
pragma solidity ^0.8.20;

contract MockReferenceApp {
    error ZeroInput();

    function run(uint256 input) external pure returns (uint256) {
        if (input == 0) revert ZeroInput();
        return input;
    }

    function ping() external pure returns (bool) {
        return true;
    }
}
