// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./EconomicTypes.sol";
import "./interfaces/IEconomicExitPolicy.sol";

contract EconomicExitPolicy is IEconomicExitPolicy {
    bytes32 private constant POLICY_MANIFEST_TYPEHASH = keccak256(
        "PolicyManifest(bytes32 policyId,uint256 policyEpoch,uint256 chainId,address policyContract,address wrapperPositionContract,address stakingPositionContract,address approvedSwapRouter,address venueCustodyA,address venueCustodyB,address collector,bytes32 feeScheduleId,bytes32 waiverEvidenceId,bytes32 evidenceHash,address holdAuthority,address sourceStateAuthority,address safetyAuthority,uint256 issuedAt,uint256 validFrom,uint256 expiresAt,bytes32 schemaVersion)"
    );
    bytes32 private constant SCHEMA_VERSION = bytes32("1.0.0");
    uint256 private constant MAX_VALID_S = 0x7fffffffffffffffffffffffffffffff5d576e7357a4501ddfe92f46681b20a0;

    struct PolicyManifest {
        bytes32 policyId;
        uint256 policyEpoch;
        uint256 chainId;
        address policyContract;
        address wrapperPositionContract;
        address stakingPositionContract;
        address approvedSwapRouter;
        address venueCustodyA;
        address venueCustodyB;
        address collector;
        bytes32 feeScheduleId;
        bytes32 waiverEvidenceId;
        bytes32 evidenceHash;
        address holdAuthority;
        address sourceStateAuthority;
        address safetyAuthority;
        uint256 issuedAt;
        uint256 validFrom;
        uint256 expiresAt;
        bytes32 schemaVersion;
    }

    struct IncidentState {
        bool active;
        bytes32 decisionReference;
    }

    error UnauthorizedRole();
    error InvalidPolicy();
    error InvalidPolicySignature();
    error PolicyUnavailable();
    error InvalidTransition();

    event PolicyActivated(bytes32 indexed policyId, uint256 indexed policyEpoch, bytes32 policyDigest);
    event PolicyRevoked(bytes32 indexed policyId, uint256 indexed policyEpoch, bytes32 policyDigest);
    event IncidentStateChanged(
        bytes32 indexed stateKey,
        uint8 indexed stateType,
        bool previousActive,
        bytes32 previousDecisionReference,
        bool currentActive,
        bytes32 currentDecisionReference
    );

    EconomicTypes.Environment public immutable environment;
    uint256 public immutable chainId;
    address public immutable manifestSigner;
    address public immutable policyController;

    PolicyManifest private activePolicy;
    bytes32 public currentPolicyDigest;
    mapping(bytes32 => bool) public revokedPolicyDigests;
    mapping(bytes32 => IncidentState) private explicitHolds;
    mapping(bytes32 => IncidentState) private sourceRestrictions;
    mapping(bytes32 => IncidentState) private sourcePauses;
    mapping(bytes32 => IncidentState) private unsafeUnwinds;

    constructor(EconomicTypes.Environment environment_, address manifestSigner_, address policyController_) {
        uint256 currentChain = EconomicTypes.requireCurrentChain(environment_);
        if (manifestSigner_ == address(0) || policyController_ == address(0)) {
            revert EconomicTypes.ZeroAddress();
        }
        if (manifestSigner_ == policyController_) revert EconomicTypes.AddressConflict();
        environment = environment_;
        chainId = currentChain;
        manifestSigner = manifestSigner_;
        policyController = policyController_;
    }

    function currentPolicyId() external view returns (bytes32) {
        return activePolicy.policyId;
    }

    function currentPolicyEpoch() external view returns (uint256) {
        return activePolicy.policyEpoch;
    }

    function currentPolicyExpiresAt() external view returns (uint256) {
        return activePolicy.expiresAt;
    }

    function policyDigest(PolicyManifest memory manifest) public view returns (bytes32) {
        return keccak256(
            abi.encodePacked(
                "\x19\x01", EconomicTypes.domainSeparator(environment, address(this)), hashPolicyManifest(manifest)
            )
        );
    }

    function hashPolicyManifest(PolicyManifest memory manifest) public pure returns (bytes32) {
        return keccak256(
            abi.encode(
                POLICY_MANIFEST_TYPEHASH,
                manifest.policyId,
                manifest.policyEpoch,
                manifest.chainId,
                manifest.policyContract,
                manifest.wrapperPositionContract,
                manifest.stakingPositionContract,
                manifest.approvedSwapRouter,
                manifest.venueCustodyA,
                manifest.venueCustodyB,
                manifest.collector,
                manifest.feeScheduleId,
                manifest.waiverEvidenceId,
                manifest.evidenceHash,
                manifest.holdAuthority,
                manifest.sourceStateAuthority,
                manifest.safetyAuthority,
                manifest.issuedAt,
                manifest.validFrom,
                manifest.expiresAt,
                manifest.schemaVersion
            )
        );
    }

    function activatePolicy(PolicyManifest calldata manifest, bytes calldata signature) external {
        EconomicTypes.requireCurrentChain(environment);
        _validateManifest(manifest);
        bytes32 digest = policyDigest(manifest);
        if (revokedPolicyDigests[digest] || !_recoversTo(digest, signature, manifestSigner)) {
            revert InvalidPolicySignature();
        }
        if (
            activePolicy.policyEpoch != 0
                && (manifest.policyId != activePolicy.policyId || manifest.policyEpoch <= activePolicy.policyEpoch)
        ) {
            revert InvalidPolicy();
        }
        activePolicy = manifest;
        currentPolicyDigest = digest;
        emit PolicyActivated(manifest.policyId, manifest.policyEpoch, digest);
    }

    function revokePolicy(bytes32 policyId, uint256 policyEpoch) external {
        EconomicTypes.requireCurrentChain(environment);
        if (msg.sender != policyController) revert UnauthorizedRole();
        if (policyId != activePolicy.policyId || policyEpoch != activePolicy.policyEpoch) revert InvalidPolicy();
        if (revokedPolicyDigests[currentPolicyDigest]) revert InvalidTransition();
        revokedPolicyDigests[currentPolicyDigest] = true;
        emit PolicyRevoked(policyId, policyEpoch, currentPolicyDigest);
    }

    function setExplicitHold(
        bytes32 entitlementId,
        address wallet,
        address positionContract,
        address assetContract,
        bytes32 decisionReference,
        bool active
    ) external {
        EconomicTypes.requireCurrentChain(environment);
        _requireActivePolicy();
        if (msg.sender != activePolicy.holdAuthority) revert UnauthorizedRole();
        if (entitlementId == bytes32(0) || wallet == address(0)) revert InvalidPolicy();
        _setIncident(
            explicitHolds,
            _holdKey(entitlementId, wallet, positionContract, assetContract),
            1,
            decisionReference,
            active
        );
    }

    function setSourceRestriction(
        address positionContract,
        address assetContract,
        bytes32 decisionReference,
        bool active
    ) external {
        EconomicTypes.requireCurrentChain(environment);
        _requireActivePolicy();
        if (msg.sender != activePolicy.sourceStateAuthority) revert UnauthorizedRole();
        _setIncident(
            sourceRestrictions, _positionAssetKey(positionContract, assetContract), 2, decisionReference, active
        );
    }

    function setSourcePause(address positionContract, address assetContract, bytes32 decisionReference, bool active)
        external
    {
        EconomicTypes.requireCurrentChain(environment);
        _requireActivePolicy();
        if (msg.sender != activePolicy.sourceStateAuthority) revert UnauthorizedRole();
        _setIncident(sourcePauses, _positionAssetKey(positionContract, assetContract), 3, decisionReference, active);
    }

    function setUnsafeUnwind(address positionContract, address assetContract, bytes32 decisionReference, bool active)
        external
    {
        EconomicTypes.requireCurrentChain(environment);
        _requireActivePolicy();
        if (msg.sender != activePolicy.safetyAuthority) revert UnauthorizedRole();
        _setIncident(unsafeUnwinds, _positionAssetKey(positionContract, assetContract), 4, decisionReference, active);
    }

    function validateReassignment(bytes32 policyId, address router, address venueCustody, address positionContract)
        external
        view
        returns (bool)
    {
        EconomicTypes.requireCurrentChain(environment);
        if (!_policyIsActive()) return false;
        return policyId == activePolicy.policyId && router == activePolicy.approvedSwapRouter
            && (venueCustody == activePolicy.venueCustodyA || venueCustody == activePolicy.venueCustodyB)
            && positionContract == activePolicy.wrapperPositionContract;
    }

    function evaluateExit(EconomicTypes.ExitRequest calldata request)
        external
        view
        override
        returns (EconomicTypes.ExitDecision memory decision)
    {
        EconomicTypes.requireCurrentChain(environment);
        _requireActivePolicy();
        if (
            request.exitPolicyId != activePolicy.policyId || request.callingContract != request.positionContract
                || !_approvedPosition(request.positionContract)
        ) revert InvalidPolicy();

        bytes32 positionKey = _positionAssetKey(request.positionContract, request.assetContract);
        IncidentState memory state = unsafeUnwinds[positionKey];
        if (state.active) return _blocked(EconomicTypes.ExitOutcome.UnsafeUnwind, state.decisionReference);
        state = sourcePauses[positionKey];
        if (state.active) return _blocked(EconomicTypes.ExitOutcome.SourcePause, state.decisionReference);
        state = sourceRestrictions[positionKey];
        if (state.active) return _blocked(EconomicTypes.ExitOutcome.SourceRestriction, state.decisionReference);
        state = explicitHolds[
            _holdKey(request.entitlementId, request.wallet, request.positionContract, request.assetContract)
        ];
        if (state.active) return _blocked(EconomicTypes.ExitOutcome.ExplicitHold, state.decisionReference);

        if (activePolicy.collector != address(0)) {
            return EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: activePolicy.collector,
                feeScheduleId: activePolicy.feeScheduleId,
                decisionReference: currentPolicyDigest
            });
        }
        return EconomicTypes.ExitDecision({
            outcome: EconomicTypes.ExitOutcome.AllowWithWaiver,
            collector: address(0),
            feeScheduleId: bytes32(0),
            decisionReference: activePolicy.waiverEvidenceId
        });
    }

    function _validateManifest(PolicyManifest calldata manifest) private view {
        if (
            manifest.policyId == bytes32(0) || manifest.policyEpoch == 0 || manifest.chainId != chainId
                || manifest.policyContract != address(this) || manifest.evidenceHash == bytes32(0)
                || manifest.schemaVersion != SCHEMA_VERSION || manifest.issuedAt > manifest.validFrom
                || manifest.validFrom >= manifest.expiresAt || block.timestamp < manifest.validFrom
                || block.timestamp >= manifest.expiresAt
        ) revert InvalidPolicy();
        bool collectorMode = manifest.collector != address(0) && manifest.feeScheduleId != bytes32(0)
            && manifest.waiverEvidenceId == bytes32(0);
        bool waiverMode = manifest.collector == address(0) && manifest.feeScheduleId == bytes32(0)
            && manifest.waiverEvidenceId != bytes32(0);
        if (!collectorMode && !waiverMode) revert InvalidPolicy();

        address[] memory addresses = new address[](9 + (collectorMode ? 1 : 0));
        addresses[0] = manifest.wrapperPositionContract;
        addresses[1] = manifest.stakingPositionContract;
        addresses[2] = manifest.approvedSwapRouter;
        addresses[3] = manifest.venueCustodyA;
        addresses[4] = manifest.venueCustodyB;
        addresses[5] = manifest.holdAuthority;
        addresses[6] = manifest.sourceStateAuthority;
        addresses[7] = manifest.safetyAuthority;
        addresses[8] = address(this);
        if (collectorMode) addresses[9] = manifest.collector;
        for (uint256 i = 0; i < addresses.length; i++) {
            if (addresses[i] == address(0)) revert InvalidPolicy();
            for (uint256 j = i + 1; j < addresses.length; j++) {
                if (addresses[i] == addresses[j]) revert InvalidPolicy();
            }
        }
    }

    function _setIncident(
        mapping(bytes32 => IncidentState) storage states,
        bytes32 key,
        uint8 stateType,
        bytes32 decisionReference,
        bool active
    ) private {
        if (
            key == bytes32(0) || (active && decisionReference == bytes32(0))
                || (!active && decisionReference != bytes32(0))
        ) {
            revert InvalidTransition();
        }
        IncidentState storage state = states[key];
        if (state.active == active) revert InvalidTransition();
        bool previousActive = state.active;
        bytes32 previousDecisionReference = state.decisionReference;
        state.active = active;
        state.decisionReference = decisionReference;
        emit IncidentStateChanged(
            key, stateType, previousActive, previousDecisionReference, active, decisionReference
        );
    }

    function _requireActivePolicy() private view {
        if (!_policyIsActive()) revert PolicyUnavailable();
    }

    function _policyIsActive() private view returns (bool) {
        return activePolicy.policyEpoch != 0 && !revokedPolicyDigests[currentPolicyDigest]
            && block.timestamp >= activePolicy.validFrom && block.timestamp < activePolicy.expiresAt;
    }

    function _approvedPosition(address positionContract) private view returns (bool) {
        return positionContract == activePolicy.wrapperPositionContract
            || positionContract == activePolicy.stakingPositionContract;
    }

    function _blocked(EconomicTypes.ExitOutcome outcome, bytes32 decisionReference)
        private
        pure
        returns (EconomicTypes.ExitDecision memory)
    {
        return EconomicTypes.ExitDecision({
            outcome: outcome, collector: address(0), feeScheduleId: bytes32(0), decisionReference: decisionReference
        });
    }

    function _holdKey(bytes32 entitlementId, address wallet, address positionContract, address assetContract)
        private
        pure
        returns (bytes32)
    {
        if (positionContract == address(0) || assetContract == address(0)) revert InvalidPolicy();
        return keccak256(abi.encode(entitlementId, wallet, positionContract, assetContract));
    }

    function _positionAssetKey(address positionContract, address assetContract) private pure returns (bytes32) {
        if (positionContract == address(0) || assetContract == address(0)) revert InvalidPolicy();
        return keccak256(abi.encode(positionContract, assetContract));
    }

    function _recoversTo(bytes32 digest, bytes calldata signature, address expected) private pure returns (bool) {
        if (signature.length != 65) return false;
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
