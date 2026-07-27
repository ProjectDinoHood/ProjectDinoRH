// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./EconomicExitPolicy.sol";
import "./EconomicTypes.sol";
import "./interfaces/IRetailAuthorizationVerifier.sol";

contract RetailAuthorizationVerifier is IRetailAuthorizationVerifier {
    bytes32 private constant SCHEMA_VERSION = bytes32("1.0.0");
    uint256 private constant MAX_VALID_S = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    struct ConsumedEntry {
        bytes32 digest;
        address wallet;
        EconomicTypes.EntryAction action;
        bytes32 assetId;
        address assetContract;
        address targetContract;
        uint256 amount;
        bytes32 policyId;
        bool pending;
        bool exists;
    }

    struct StoredEntitlement {
        bytes32 entitlementHash;
        address wallet;
        bytes32 assetId;
        address assetContract;
        address positionContract;
        bytes32 exitPolicyId;
        uint256 expiresAt;
        uint256 unwrapRemaining;
        uint256 unstakeRemaining;
        uint256 claimRemaining;
        address claimAssetContract;
        bool exists;
    }

    error UnauthorizedRole();
    error InvalidAuthorization();
    error InvalidSignature();
    error AuthorizationReplay();
    error AuthorizationRevoked();
    error NonceSuperseded();
    error InvalidEntitlement();
    error ExitBlocked(EconomicTypes.ExitOutcome outcome);
    error InvalidReassignment();
    error InvalidTransition();

    event AuthorizationSignerChanged(address indexed previousSigner, address indexed currentSigner);
    event EntryAuthorizationRevoked(bytes32 indexed authorizationId);
    event MinimumNonceAdvanced(address indexed wallet, EconomicTypes.EntryAction indexed action, uint256 nonce);

    EconomicTypes.Environment public immutable environment;
    uint256 public immutable chainId;
    address public immutable authorizationController;
    EconomicExitPolicy public immutable exitPolicy;
    address public currentAuthorizationSigner;

    mapping(bytes32 => ConsumedEntry) private consumedEntries;
    mapping(bytes32 => StoredEntitlement) private entitlements;
    mapping(bytes32 => bool) public revokedAuthorizationIds;
    mapping(bytes32 => bool) private usedWalletActionNonces;
    mapping(address => mapping(EconomicTypes.EntryAction => uint256)) public minimumNonces;
    mapping(bytes32 => bool) public usedReassignments;

    constructor(
        EconomicTypes.Environment environment_,
        address authorizationSigner_,
        address authorizationController_,
        EconomicExitPolicy exitPolicy_
    ) {
        uint256 currentChain = EconomicTypes.requireCurrentChain(environment_);
        if (
            authorizationSigner_ == address(0) || authorizationController_ == address(0)
                || address(exitPolicy_) == address(0)
        ) revert EconomicTypes.ZeroAddress();
        if (
            authorizationSigner_ == authorizationController_ || authorizationSigner_ == address(exitPolicy_)
                || authorizationController_ == address(exitPolicy_)
        ) revert EconomicTypes.AddressConflict();
        if (exitPolicy_.environment() != environment_ || exitPolicy_.chainId() != currentChain) {
            revert InvalidAuthorization();
        }
        environment = environment_;
        chainId = currentChain;
        currentAuthorizationSigner = authorizationSigner_;
        authorizationController = authorizationController_;
        exitPolicy = exitPolicy_;
    }

    function setAuthorizationSigner(address signer) external {
        EconomicTypes.requireCurrentChain(environment);
        if (msg.sender != authorizationController) revert UnauthorizedRole();
        if (signer == currentAuthorizationSigner || signer == authorizationController || signer == address(exitPolicy))
        {
            revert InvalidTransition();
        }
        address previous = currentAuthorizationSigner;
        currentAuthorizationSigner = signer;
        emit AuthorizationSignerChanged(previous, signer);
    }

    function revokeEntryAuthorization(bytes32 authorizationId) external {
        EconomicTypes.requireCurrentChain(environment);
        if (msg.sender != authorizationController) revert UnauthorizedRole();
        if (
            authorizationId == bytes32(0) || revokedAuthorizationIds[authorizationId]
                || consumedEntries[authorizationId].exists
        ) {
            revert InvalidTransition();
        }
        revokedAuthorizationIds[authorizationId] = true;
        emit EntryAuthorizationRevoked(authorizationId);
    }

    function advanceMinimumNonce(address wallet, EconomicTypes.EntryAction action, uint256 minimumNonce) external {
        EconomicTypes.requireCurrentChain(environment);
        if (msg.sender != authorizationController) revert UnauthorizedRole();
        if (
            wallet == address(0) || action == EconomicTypes.EntryAction.Unset
                || minimumNonce <= minimumNonces[wallet][action]
        ) {
            revert InvalidTransition();
        }
        minimumNonces[wallet][action] = minimumNonce;
        emit MinimumNonceAdvanced(wallet, action, minimumNonce);
    }

    function consumeEntryAuthorization(
        EconomicTypes.EntryAuthorization calldata authorization,
        bytes calldata signature,
        uint256 requestedAmount
    ) external override returns (bytes32 authorizationId) {
        EconomicTypes.requireCurrentChain(environment);
        _validateEntry(authorization, requestedAmount);
        if (revokedAuthorizationIds[authorization.authorizationId]) revert AuthorizationRevoked();
        if (consumedEntries[authorization.authorizationId].exists) revert AuthorizationReplay();
        if (authorization.nonce < minimumNonces[authorization.wallet][authorization.action]) revert NonceSuperseded();
        bytes32 nonceKey = keccak256(abi.encode(authorization.wallet, authorization.action, authorization.nonce));
        if (usedWalletActionNonces[nonceKey]) revert AuthorizationReplay();

        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                EconomicTypes.domainSeparator(environment, address(this)),
                EconomicTypes.hashEntryAuthorization(authorization)
            )
        );
        if (!_recoversTo(digest, signature, currentAuthorizationSigner)) revert InvalidSignature();

        usedWalletActionNonces[nonceKey] = true;
        consumedEntries[authorization.authorizationId] = ConsumedEntry({
            digest: digest,
            wallet: authorization.wallet,
            action: authorization.action,
            assetId: authorization.assetId,
            assetContract: authorization.assetContract,
            targetContract: authorization.targetContract,
            amount: requestedAmount,
            policyId: authorization.policyId,
            pending: true,
            exists: true
        });
        emit EntryAuthorizationConsumed(authorization.authorizationId, authorization.wallet);
        return authorization.authorizationId;
    }

    function recordExitEntitlement(bytes32 authorizationId, EconomicTypes.ExitEntitlement calldata entitlement)
        external
        override
        returns (bytes32 entitlementId)
    {
        EconomicTypes.requireCurrentChain(environment);
        ConsumedEntry storage entry = consumedEntries[authorizationId];
        if (!entry.exists || !entry.pending || msg.sender != entry.targetContract) revert InvalidEntitlement();
        if (
            entitlement.entitlementId == bytes32(0) || entitlements[entitlement.entitlementId].exists
                || entitlement.wallet != entry.wallet || entitlement.chainId != chainId
                || entitlement.assetId != entry.assetId || entitlement.assetContract != entry.assetContract
                || entitlement.positionContract != entry.targetContract || entitlement.exitPolicyId != entry.policyId
                || entitlement.recordedAt != block.timestamp || entitlement.expiresAt <= block.timestamp
                || entitlement.expiresAt > exitPolicy.currentPolicyExpiresAt()
                || entitlement.exitPolicyId != exitPolicy.currentPolicyId()
                || entitlement.schemaVersion != SCHEMA_VERSION
        ) revert InvalidEntitlement();

        StoredEntitlement memory stored;
        stored.entitlementHash = EconomicTypes.hashExitEntitlement(entitlement);
        stored.wallet = entitlement.wallet;
        stored.assetId = entitlement.assetId;
        stored.assetContract = entitlement.assetContract;
        stored.positionContract = entitlement.positionContract;
        stored.exitPolicyId = entitlement.exitPolicyId;
        stored.expiresAt = entitlement.expiresAt;
        stored.exists = true;

        if (entry.action == EconomicTypes.EntryAction.Wrap) {
            if (
                entitlement.actionLimits.length != 1
                    || entitlement.actionLimits[0].action != EconomicTypes.ExitAction.Unwrap
                    || entitlement.actionLimits[0].assetContract != entry.assetContract
                    || entitlement.actionLimits[0].maximumAmount != entry.amount
            ) revert InvalidEntitlement();
            stored.unwrapRemaining = entry.amount;
        } else if (entry.action == EconomicTypes.EntryAction.Stake) {
            if (
                entitlement.actionLimits.length != 2
                    || entitlement.actionLimits[0].action != EconomicTypes.ExitAction.Unstake
                    || entitlement.actionLimits[0].assetContract != entry.assetContract
                    || entitlement.actionLimits[0].maximumAmount != entry.amount
                    || entitlement.actionLimits[1].action != EconomicTypes.ExitAction.Claim
                    || entitlement.actionLimits[1].assetContract == address(0)
                    || entitlement.actionLimits[1].maximumAmount == 0
            ) revert InvalidEntitlement();
            stored.unstakeRemaining = entry.amount;
            stored.claimRemaining = entitlement.actionLimits[1].maximumAmount;
            stored.claimAssetContract = entitlement.actionLimits[1].assetContract;
        } else {
            revert InvalidEntitlement();
        }

        entitlements[entitlement.entitlementId] = stored;
        entry.pending = false;
        emit ExitEntitlementRecorded(authorizationId, entitlement.entitlementId, entitlement.wallet);
        return entitlement.entitlementId;
    }

    function consumeExitEntitlement(EconomicTypes.ExitRequest calldata request)
        external
        override
        returns (EconomicTypes.ExitDecision memory decision)
    {
        EconomicTypes.requireCurrentChain(environment);
        StoredEntitlement storage entitlement = entitlements[request.entitlementId];
        if (
            !entitlement.exists || block.timestamp >= entitlement.expiresAt || request.amount == 0
                || msg.sender != request.callingContract || request.callingContract != entitlement.positionContract
                || request.positionContract != entitlement.positionContract || request.wallet != entitlement.wallet
                || request.destination != entitlement.wallet
                || request.assetContract
                    != (
                        request.action == EconomicTypes.ExitAction.Claim
                            ? entitlement.claimAssetContract
                            : entitlement.assetContract
                    )
                || request.exitPolicyId != entitlement.exitPolicyId
        ) revert InvalidEntitlement();
        uint256 remaining = _remaining(entitlement, request.action);
        if (request.amount > remaining) revert EconomicTypes.ExhaustedEntitlement();

        decision = exitPolicy.evaluateExit(request);
        if (decision.outcome == EconomicTypes.ExitOutcome.AllowWithCollector) {
            if (decision.collector == address(0) || decision.feeScheduleId == bytes32(0)) {
                revert EconomicTypes.UnsupportedExitDecision();
            }
        } else if (decision.outcome == EconomicTypes.ExitOutcome.AllowWithWaiver) {
            if (
                decision.collector != address(0) || decision.feeScheduleId != bytes32(0)
                    || decision.decisionReference == bytes32(0)
            ) revert EconomicTypes.UnsupportedExitDecision();
        } else if (
            decision.outcome == EconomicTypes.ExitOutcome.ExplicitHold
                || decision.outcome == EconomicTypes.ExitOutcome.SourceRestriction
                || decision.outcome == EconomicTypes.ExitOutcome.SourcePause
                || decision.outcome == EconomicTypes.ExitOutcome.UnsafeUnwind
        ) {
            revert ExitBlocked(decision.outcome);
        } else {
            revert EconomicTypes.UnsupportedExitDecision();
        }

        _setRemaining(entitlement, request.action, remaining - request.amount);
        emit ExitEntitlementConsumed(request.entitlementId, request.action, request.amount, decision.outcome);
    }

    function reassignExitEntitlement(
        bytes32 entryAuthorizationId,
        EconomicTypes.EntitlementReassignment calldata reassignment
    ) external override returns (bytes32 destinationEntitlementId) {
        EconomicTypes.requireCurrentChain(environment);
        ConsumedEntry storage entry = consumedEntries[entryAuthorizationId];
        StoredEntitlement storage source = entitlements[reassignment.sourceEntitlementId];
        bytes32 reassignmentHash = EconomicTypes.hashEntitlementReassignment(reassignment);
        bool sourceMatches = entry.wallet == reassignment.sourceWallet;
        bool destinationMatches = entry.wallet == reassignment.destinationWallet;
        if (
            entryAuthorizationId != reassignment.entryAuthorizationId || !entry.exists || !entry.pending
                || entry.action != EconomicTypes.EntryAction.Swap || msg.sender != entry.targetContract
                || msg.sender != reassignment.callingRouter || !source.exists || block.timestamp >= source.expiresAt
                || source.wallet != reassignment.sourceWallet
                || source.positionContract != reassignment.positionContract
                || source.assetContract != reassignment.assetContract || source.assetId != entry.assetId
                || source.exitPolicyId != reassignment.exitPolicyId || entry.policyId != reassignment.exitPolicyId
                || entry.assetContract != reassignment.assetContract || entry.amount != reassignment.amount
                || reassignment.sourceWallet == reassignment.destinationWallet
                || reassignment.sourceWallet == reassignment.venueCustody
                || reassignment.destinationWallet == reassignment.venueCustody || sourceMatches == destinationMatches
                || source.unstakeRemaining != 0 || source.claimRemaining != 0 || reassignment.amount == 0
                || source.unwrapRemaining < reassignment.amount || usedReassignments[reassignmentHash]
                || entitlements[reassignmentHash].exists
                || !exitPolicy.validateReassignment(
                    reassignment.exitPolicyId,
                    reassignment.callingRouter,
                    reassignment.venueCustody,
                    reassignment.positionContract
                )
        ) revert InvalidReassignment();

        source.unwrapRemaining -= reassignment.amount;
        uint256 destinationExpiry = source.expiresAt;
        uint256 policyExpiry = exitPolicy.currentPolicyExpiresAt();
        if (policyExpiry < destinationExpiry) destinationExpiry = policyExpiry;
        entitlements[reassignmentHash] = StoredEntitlement({
            entitlementHash: reassignmentHash,
            wallet: reassignment.destinationWallet,
            assetId: source.assetId,
            assetContract: source.assetContract,
            positionContract: source.positionContract,
            exitPolicyId: source.exitPolicyId,
            expiresAt: destinationExpiry,
            unwrapRemaining: reassignment.amount,
            unstakeRemaining: 0,
            claimRemaining: 0,
            claimAssetContract: address(0),
            exists: true
        });
        entry.pending = false;
        usedReassignments[reassignmentHash] = true;
        emit ExitEntitlementReassigned(
            reassignment.sourceEntitlementId, reassignmentHash, reassignment.destinationWallet, reassignment.amount
        );
        return reassignmentHash;
    }

    function remainingExitAmount(bytes32 entitlementId, EconomicTypes.ExitAction action)
        external
        view
        returns (uint256)
    {
        StoredEntitlement storage entitlement = entitlements[entitlementId];
        if (!entitlement.exists) return 0;
        return _remaining(entitlement, action);
    }

    function _validateEntry(EconomicTypes.EntryAuthorization calldata authorization, uint256 requestedAmount)
        private
        view
    {
        if (
            currentAuthorizationSigner == address(0) || authorization.authorizationId == bytes32(0)
                || authorization.wallet == address(0) || authorization.chainId != chainId
                || authorization.policyId == bytes32(0) || authorization.providerId == bytes32(0)
                || authorization.action == EconomicTypes.EntryAction.Unset || authorization.assetId == bytes32(0)
                || authorization.assetContract == address(0) || authorization.targetContract == address(0)
                || msg.sender != authorization.targetContract || requestedAmount == 0
                || requestedAmount > authorization.maximumAmount || authorization.issuedAt > authorization.validFrom
                || authorization.validFrom >= authorization.expiresAt || block.timestamp < authorization.validFrom
                || block.timestamp >= authorization.expiresAt || authorization.schemaVersion != SCHEMA_VERSION
        ) revert InvalidAuthorization();
    }

    function _remaining(StoredEntitlement storage entitlement, EconomicTypes.ExitAction action)
        private
        view
        returns (uint256)
    {
        if (action == EconomicTypes.ExitAction.Unwrap) return entitlement.unwrapRemaining;
        if (action == EconomicTypes.ExitAction.Unstake) return entitlement.unstakeRemaining;
        if (action == EconomicTypes.ExitAction.Claim) return entitlement.claimRemaining;
        revert EconomicTypes.InvalidAction();
    }

    function _setRemaining(StoredEntitlement storage entitlement, EconomicTypes.ExitAction action, uint256 amount)
        private
    {
        if (action == EconomicTypes.ExitAction.Unwrap) entitlement.unwrapRemaining = amount;
        else if (action == EconomicTypes.ExitAction.Unstake) entitlement.unstakeRemaining = amount;
        else if (action == EconomicTypes.ExitAction.Claim) entitlement.claimRemaining = amount;
        else revert EconomicTypes.InvalidAction();
    }

    function _recoversTo(bytes32 digest, bytes calldata signature, address expected) private pure returns (bool) {
        if (signature.length != 65 || expected == address(0)) return false;
        bytes32 r;
        bytes32 s;
        uint8 v;
        assembly ("memory-safe") {
            r := calldataload(signature.offset)
            s := calldataload(add(signature.offset, 32))
            v := byte(0, calldataload(add(signature.offset, 64)))
        }
        return r != bytes32(0) && s != bytes32(0) && uint256(s) <= MAX_VALID_S && (v == 27 || v == 28)
            && ecrecover(digest, v, r, s) == expected;
    }
}
