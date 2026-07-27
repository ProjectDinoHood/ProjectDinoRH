// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

library EconomicTypes {
    string internal constant DOMAIN_NAME = "PROJECT DINO Economic";
    string internal constant DOMAIN_VERSION = "1";
    bytes32 internal constant ENTRY_AUTHORIZATION_TYPEHASH = keccak256(
        "EntryAuthorization(bytes32 authorizationId,address wallet,uint256 chainId,bytes32 policyId,bytes32 providerId,uint8 action,bytes32 assetId,address assetContract,address targetContract,uint256 maximumAmount,uint256 nonce,uint256 issuedAt,uint256 validFrom,uint256 expiresAt,bytes32 schemaVersion)"
    );
    bytes32 internal constant EXIT_ACTION_LIMIT_TYPEHASH =
        keccak256("ExitActionLimit(uint8 action,address assetContract,uint256 maximumAmount)");
    bytes32 internal constant EXIT_ENTITLEMENT_TYPEHASH = keccak256(
        "ExitEntitlement(bytes32 entitlementId,address wallet,uint256 chainId,bytes32 assetId,address assetContract,address positionContract,ExitActionLimit[] actionLimits,bytes32 exitPolicyId,uint256 recordedAt,uint256 expiresAt,bytes32 schemaVersion)ExitActionLimit(uint8 action,address assetContract,uint256 maximumAmount)"
    );
    bytes32 internal constant EXIT_REQUEST_TYPEHASH = keccak256(
        "ExitRequest(bytes32 entitlementId,address wallet,address destination,address positionContract,address assetContract,uint8 action,uint256 amount,bytes32 exitPolicyId,address callingContract)"
    );
    bytes32 internal constant ENTITLEMENT_REASSIGNMENT_TYPEHASH = keccak256(
        "EntitlementReassignment(bytes32 entryAuthorizationId,bytes32 sourceEntitlementId,address sourceWallet,address destinationWallet,address positionContract,address assetContract,uint256 amount,bytes32 exitPolicyId,address venueCustody,address callingRouter)"
    );

    enum Environment {
        Unset,
        Testnet,
        Mainnet
    }

    enum EntryAction {
        Unset,
        Wrap,
        Swap,
        Stake
    }

    enum ExitAction {
        Unset,
        Unwrap,
        Unstake,
        Claim
    }

    enum FeeAction {
        Unset,
        Wrap,
        Unwrap,
        Swap
    }

    enum ExitOutcome {
        Unset,
        AllowWithCollector,
        AllowWithWaiver,
        ExplicitHold,
        SourceRestriction,
        SourcePause,
        UnsafeUnwind
    }

    struct EntryAuthorization {
        bytes32 authorizationId;
        address wallet;
        uint256 chainId;
        bytes32 policyId;
        bytes32 providerId;
        EntryAction action;
        bytes32 assetId;
        address assetContract;
        address targetContract;
        uint256 maximumAmount;
        uint256 nonce;
        uint256 issuedAt;
        uint256 validFrom;
        uint256 expiresAt;
        bytes32 schemaVersion;
    }

    struct ExitActionLimit {
        ExitAction action;
        address assetContract;
        uint256 maximumAmount;
    }

    struct ExitEntitlement {
        bytes32 entitlementId;
        address wallet;
        uint256 chainId;
        bytes32 assetId;
        address assetContract;
        address positionContract;
        ExitActionLimit[] actionLimits;
        bytes32 exitPolicyId;
        uint256 recordedAt;
        uint256 expiresAt;
        bytes32 schemaVersion;
    }

    struct ExitRequest {
        bytes32 entitlementId;
        address wallet;
        address destination;
        address positionContract;
        address assetContract;
        ExitAction action;
        uint256 amount;
        bytes32 exitPolicyId;
        address callingContract;
    }

    struct ExitDecision {
        ExitOutcome outcome;
        address collector;
        bytes32 feeScheduleId;
        bytes32 decisionReference;
    }

    struct EntitlementReassignment {
        bytes32 entryAuthorizationId;
        bytes32 sourceEntitlementId;
        address sourceWallet;
        address destinationWallet;
        address positionContract;
        address assetContract;
        uint256 amount;
        bytes32 exitPolicyId;
        address venueCustody;
        address callingRouter;
    }

    error InvalidEnvironment();
    error WrongEnvironmentChain(uint256 expected, uint256 actual);
    error ZeroAddress();
    error AddressConflict();
    error InvalidAction();
    error InvalidAmount();
    error InvalidWindow();
    error NoncanonicalActionLimits();
    error WrongWallet();
    error WrongDestination();
    error WrongCaller();
    error WrongRouter();
    error ExhaustedEntitlement();
    error UnsupportedExitDecision();

    function expectedChainId(Environment environment) internal pure returns (uint256) {
        if (environment == Environment.Testnet) return 46630;
        if (environment == Environment.Mainnet) return 4663;
        revert InvalidEnvironment();
    }

    function requireCurrentChain(Environment environment) internal view returns (uint256 chainId) {
        chainId = expectedChainId(environment);
        if (block.chainid != chainId) revert WrongEnvironmentChain(chainId, block.chainid);
    }

    function domainSeparator(Environment environment, address verifyingContract) internal pure returns (bytes32) {
        if (verifyingContract == address(0)) revert ZeroAddress();
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(DOMAIN_NAME)),
                keccak256(bytes(DOMAIN_VERSION)),
                expectedChainId(environment),
                verifyingContract
            )
        );
    }

    function hashEntryAuthorization(EntryAuthorization memory authorization) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                ENTRY_AUTHORIZATION_TYPEHASH,
                authorization.authorizationId,
                authorization.wallet,
                authorization.chainId,
                authorization.policyId,
                authorization.providerId,
                authorization.action,
                authorization.assetId,
                authorization.assetContract,
                authorization.targetContract,
                authorization.maximumAmount,
                authorization.nonce,
                authorization.issuedAt,
                authorization.validFrom,
                authorization.expiresAt,
                authorization.schemaVersion
            )
        );
    }

    function hashExitActionLimit(ExitActionLimit memory limit) internal pure returns (bytes32) {
        return keccak256(abi.encode(EXIT_ACTION_LIMIT_TYPEHASH, limit.action, limit.assetContract, limit.maximumAmount));
    }

    function hashExitEntitlement(ExitEntitlement memory entitlement) internal pure returns (bytes32) {
        bytes32[] memory limitHashes = new bytes32[](entitlement.actionLimits.length);
        for (uint256 index = 0; index < entitlement.actionLimits.length; index++) {
            limitHashes[index] = hashExitActionLimit(entitlement.actionLimits[index]);
        }
        return keccak256(
            abi.encode(
                EXIT_ENTITLEMENT_TYPEHASH,
                entitlement.entitlementId,
                entitlement.wallet,
                entitlement.chainId,
                entitlement.assetId,
                entitlement.assetContract,
                entitlement.positionContract,
                keccak256(abi.encodePacked(limitHashes)),
                entitlement.exitPolicyId,
                entitlement.recordedAt,
                entitlement.expiresAt,
                entitlement.schemaVersion
            )
        );
    }

    function hashExitRequest(ExitRequest memory request) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                EXIT_REQUEST_TYPEHASH,
                request.entitlementId,
                request.wallet,
                request.destination,
                request.positionContract,
                request.assetContract,
                request.action,
                request.amount,
                request.exitPolicyId,
                request.callingContract
            )
        );
    }

    function hashEntitlementReassignment(EntitlementReassignment memory reassignment) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                ENTITLEMENT_REASSIGNMENT_TYPEHASH,
                reassignment.entryAuthorizationId,
                reassignment.sourceEntitlementId,
                reassignment.sourceWallet,
                reassignment.destinationWallet,
                reassignment.positionContract,
                reassignment.assetContract,
                reassignment.amount,
                reassignment.exitPolicyId,
                reassignment.venueCustody,
                reassignment.callingRouter
            )
        );
    }
}
