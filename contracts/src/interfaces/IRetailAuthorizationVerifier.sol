// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../EconomicTypes.sol";

interface IRetailAuthorizationVerifier {
    event EntryAuthorizationConsumed(bytes32 indexed authorizationId, address indexed wallet);
    event ExitEntitlementRecorded(bytes32 indexed authorizationId, bytes32 indexed entitlementId, address wallet);
    event ExitEntitlementConsumed(
        bytes32 indexed entitlementId,
        EconomicTypes.ExitAction indexed action,
        uint256 amount,
        EconomicTypes.ExitOutcome outcome
    );
    event ExitEntitlementReassigned(
        bytes32 indexed sourceEntitlementId,
        bytes32 indexed destinationEntitlementId,
        address indexed destinationWallet,
        uint256 amount
    );

    function consumeEntryAuthorization(
        EconomicTypes.EntryAuthorization calldata authorization,
        bytes calldata signature,
        uint256 requestedAmount
    ) external returns (bytes32 authorizationId);

    function recordExitEntitlement(bytes32 authorizationId, EconomicTypes.ExitEntitlement calldata entitlement)
        external
        returns (bytes32 entitlementId);

    function consumeExitEntitlement(EconomicTypes.ExitRequest calldata request)
        external
        returns (EconomicTypes.ExitDecision memory decision);

    function reassignExitEntitlement(
        bytes32 entryAuthorizationId,
        EconomicTypes.EntitlementReassignment calldata reassignment
    ) external returns (bytes32 destinationEntitlementId);
}
