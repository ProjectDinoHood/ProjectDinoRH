// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

interface IDinoStakingDistributor {
    event UsdGRewardNotified(uint256 amount);

    function totalEligibleStake() external view returns (uint256);

    function notifyUsdGReward(uint256 amount) external;
}
