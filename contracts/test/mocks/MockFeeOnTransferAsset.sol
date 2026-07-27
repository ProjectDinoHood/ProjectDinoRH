// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./MockExactAsset.sol";

contract MockFeeOnTransferAsset is MockExactAsset {
    uint256 public immutable feeBasisPoints;

    constructor(uint8 decimals_, uint256 feeBasisPoints_) MockExactAsset(decimals_) {
        feeBasisPoints = feeBasisPoints_;
    }

    function _move(address from, address to, uint256 amount) internal override {
        require(!paused, "paused");
        require(to != address(0) && balanceOf[from] >= amount, "transfer");
        uint256 fee = amount * feeBasisPoints / 10_000;
        balanceOf[from] -= amount;
        balanceOf[to] += amount - fee;
        emit Transfer(from, to, amount - fee);
    }
}
