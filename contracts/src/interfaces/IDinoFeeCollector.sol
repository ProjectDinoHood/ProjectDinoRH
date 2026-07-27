// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../EconomicTypes.sol";

interface IDinoFeeCollector {
    event UsdGFeeCollected(
        bytes32 indexed feeScheduleId,
        EconomicTypes.FeeAction indexed action,
        address indexed payer,
        uint256 collectedAmount
    );

    function collectUsdGFee(
        bytes32 feeScheduleId,
        EconomicTypes.FeeAction action,
        address payer,
        uint256 exactUsdGAmount
    ) external returns (uint256 collectedAmount);
}
