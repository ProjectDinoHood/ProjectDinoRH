// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./MockExactAsset.sol";

contract MockCallbackAsset is MockExactAsset {
    address public callbackTarget;
    bytes public callbackData;

    constructor(uint8 decimals_) MockExactAsset(decimals_) {}

    function configureCallback(address target, bytes calldata data) external {
        callbackTarget = target;
        callbackData = data;
    }

    function transferFrom(address from, address to, uint256 amount) external override returns (bool) {
        address target = callbackTarget;
        if (target != address(0)) {
            (bool ok, bytes memory result) = target.call(callbackData);
            if (!ok) {
                assembly {
                    revert(add(result, 32), mload(result))
                }
            }
        }
        uint256 available = allowance[from][msg.sender];
        require(available >= amount, "allowance");
        allowance[from][msg.sender] = available - amount;
        _move(from, to, amount);
        return true;
    }
}
