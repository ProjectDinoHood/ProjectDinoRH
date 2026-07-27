// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./MockExactAsset.sol";

contract MockRebasingAsset is MockExactAsset {
    constructor(uint8 decimals_) MockExactAsset(decimals_) {}

    function rebase(address wallet, uint256 amount) external {
        balanceOf[wallet] += amount;
        emit Transfer(address(0), wallet, amount);
    }
}
