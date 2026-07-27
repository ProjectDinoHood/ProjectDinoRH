// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../EconomicTypes.sol";

interface IEconomicExitPolicy {
    function evaluateExit(EconomicTypes.ExitRequest calldata request)
        external
        view
        returns (EconomicTypes.ExitDecision memory decision);
}
