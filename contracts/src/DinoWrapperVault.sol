// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "./DinoWrappedAsset.sol";
import "./EconomicTypes.sol";
import "./interfaces/IDinoFeeCollector.sol";
import "./interfaces/IRetailAuthorizationVerifier.sol";

interface IEconomicDependencyMetadata {
    function environment() external view returns (EconomicTypes.Environment);

    function chainId() external view returns (uint256);
}

interface IAuthorizationVerifierMetadata is IEconomicDependencyMetadata {
    function exitPolicy() external view returns (address);
}

contract DinoWrapperVault {
    struct Config {
        EconomicTypes.Environment environment;
        bytes32 assetId;
        address sourceToken;
        bytes32 sourceCodeHash;
        address authorizationVerifier;
        bytes32 verifierCodeHash;
        address exitPolicy;
        bytes32 exitPolicyCodeHash;
        address feeCollector;
        bytes32 feeCollectorCodeHash;
        bytes32 wrapFeeScheduleId;
        bytes32 unwrapFeeScheduleId;
        address approvedRouter;
        bytes32 routerCodeHash;
        address venueCustodyA;
        address venueCustodyB;
        address entryPauseAuthority;
    }

    EconomicTypes.Environment public immutable environment;
    uint256 public immutable chainId;
    bytes32 public immutable assetId;
    address public immutable sourceToken;
    bytes32 public immutable sourceCodeHash;
    uint8 public immutable sourceDecimals;
    address public immutable authorizationVerifier;
    bytes32 public immutable verifierCodeHash;
    address public immutable exitPolicy;
    bytes32 public immutable exitPolicyCodeHash;
    address public immutable feeCollector;
    bytes32 public immutable feeCollectorCodeHash;
    bytes32 public immutable wrapFeeScheduleId;
    bytes32 public immutable unwrapFeeScheduleId;
    address public immutable approvedRouter;
    bytes32 public immutable routerCodeHash;
    address public immutable venueCustodyA;
    address public immutable venueCustodyB;
    address public immutable entryPauseAuthority;
    DinoWrappedAsset public immutable wrappedAsset;
    bool public entryPaused;
    uint256 private entered;

    error InvalidConfiguration();
    error CodeHashMismatch(address target, bytes32 expected, bytes32 actual);
    error InvalidTokenResponse();
    error BackingMismatch(uint256 sourceBalance, uint256 wrappedSupply);
    error UnauthorizedRole();
    error InvalidTransition();
    error InvalidWrapBinding();
    error EntryPaused();
    error FeeMismatch();
    error BalanceDeltaMismatch();
    error ReentrantCall();
    error DecimalsMismatch(uint8 expected, uint8 actual);
    error InvalidUnwrapBinding();
    error UnsupportedExitDecision();

    event EntryPauseChanged(bool previousPaused, bool currentPaused);
    event Wrapped(
        address indexed wallet,
        bytes32 indexed authorizationId,
        bytes32 indexed entitlementId,
        uint256 sourceAmount,
        bytes32 feeScheduleId
    );
    event Unwrapped(
        address indexed wallet,
        bytes32 indexed entitlementId,
        uint256 sourceAmount,
        EconomicTypes.ExitOutcome outcome,
        bytes32 feeScheduleId
    );

    modifier nonReentrant() {
        if (entered != 0) revert ReentrantCall();
        entered = 1;
        _;
        entered = 0;
    }

    constructor(Config memory config) {
        chainId = EconomicTypes.requireCurrentChain(config.environment);
        _validateNonzeroConfiguration(config);
        _requireCode(config.sourceToken, config.sourceCodeHash);
        _requireCode(config.authorizationVerifier, config.verifierCodeHash);
        _requireCode(config.exitPolicy, config.exitPolicyCodeHash);
        _requireCode(config.feeCollector, config.feeCollectorCodeHash);
        _requireCode(config.approvedRouter, config.routerCodeHash);
        _requireDependencyBindings(config);
        environment = config.environment;
        assetId = config.assetId;
        sourceToken = config.sourceToken;
        sourceCodeHash = config.sourceCodeHash;
        sourceDecimals = _readDecimals(config.sourceToken);
        authorizationVerifier = config.authorizationVerifier;
        verifierCodeHash = config.verifierCodeHash;
        exitPolicy = config.exitPolicy;
        exitPolicyCodeHash = config.exitPolicyCodeHash;
        feeCollector = config.feeCollector;
        feeCollectorCodeHash = config.feeCollectorCodeHash;
        wrapFeeScheduleId = config.wrapFeeScheduleId;
        unwrapFeeScheduleId = config.unwrapFeeScheduleId;
        approvedRouter = config.approvedRouter;
        routerCodeHash = config.routerCodeHash;
        venueCustodyA = config.venueCustodyA;
        venueCustodyB = config.venueCustodyB;
        entryPauseAuthority = config.entryPauseAuthority;
        uint256 openingBalance = _sourceBalance(config.sourceToken, address(this));
        if (openingBalance != 0) revert BackingMismatch(openingBalance, 0);
        wrappedAsset = new DinoWrappedAsset(
            config.environment,
            sourceDecimals,
            address(this),
            config.approvedRouter,
            config.venueCustodyA,
            config.venueCustodyB
        );
    }

    function setEntryPaused(bool paused) external nonReentrant {
        EconomicTypes.requireCurrentChain(environment);
        _requireOperationalBacking();
        if (msg.sender != entryPauseAuthority) revert UnauthorizedRole();
        bool previous = entryPaused;
        if (previous == paused) revert InvalidTransition();
        entryPaused = paused;
        emit EntryPauseChanged(previous, paused);
    }

    function wrap(
        EconomicTypes.EntryAuthorization calldata authorization,
        bytes calldata signature,
        uint256 sourceAmount,
        uint256 exactUsdGFeeAmount,
        EconomicTypes.ExitEntitlement calldata entitlement
    ) external nonReentrant returns (uint256 wrappedAmount) {
        EconomicTypes.requireCurrentChain(environment);
        _requireOperationalBacking();
        if (entryPaused) revert EntryPaused();
        _requireWrapBindings(authorization, sourceAmount, entitlement);
        if (exactUsdGFeeAmount == 0) revert FeeMismatch();
        bytes32 authorizationId = IRetailAuthorizationVerifier(authorizationVerifier)
            .consumeEntryAuthorization(authorization, signature, sourceAmount);
        uint256 collected = IDinoFeeCollector(feeCollector)
            .collectUsdGFee(wrapFeeScheduleId, EconomicTypes.FeeAction.Wrap, msg.sender, exactUsdGFeeAmount);
        if (collected != exactUsdGFeeAmount) revert FeeMismatch();
        uint256 sourceBalanceBefore = _sourceBalance(sourceToken, address(this));
        _callExactToken(
            abi.encodeWithSignature("transferFrom(address,address,uint256)", msg.sender, address(this), sourceAmount)
        );
        if (_sourceBalance(sourceToken, address(this)) != sourceBalanceBefore + sourceAmount) {
            revert BalanceDeltaMismatch();
        }
        wrappedAsset.mint(msg.sender, sourceAmount);
        IRetailAuthorizationVerifier(authorizationVerifier).recordExitEntitlement(authorizationId, entitlement);
        _requireExactBacking();
        emit Wrapped(msg.sender, authorizationId, entitlement.entitlementId, sourceAmount, wrapFeeScheduleId);
        return sourceAmount;
    }

    function _requireWrapBindings(
        EconomicTypes.EntryAuthorization calldata authorization,
        uint256 sourceAmount,
        EconomicTypes.ExitEntitlement calldata entitlement
    ) private view {
        if (
            authorization.wallet != msg.sender || authorization.chainId != chainId
                || authorization.action != EconomicTypes.EntryAction.Wrap || authorization.assetId != assetId
                || authorization.assetContract != sourceToken || authorization.targetContract != address(this)
                || sourceAmount == 0 || sourceAmount > authorization.maximumAmount || entitlement.wallet != msg.sender
                || entitlement.chainId != chainId || entitlement.assetId != assetId
                || entitlement.assetContract != sourceToken || entitlement.positionContract != address(this)
                || entitlement.exitPolicyId != authorization.policyId || entitlement.actionLimits.length != 1
                || entitlement.actionLimits[0].action != EconomicTypes.ExitAction.Unwrap
                || entitlement.actionLimits[0].assetContract != sourceToken
                || entitlement.actionLimits[0].maximumAmount != sourceAmount
        ) revert InvalidWrapBinding();
    }

    function unwrap(EconomicTypes.ExitRequest calldata request, uint256 exactUsdGFeeAmount)
        external
        nonReentrant
        returns (uint256 sourceAmount)
    {
        EconomicTypes.requireCurrentChain(environment);
        _requireUnwrapOperationalBacking();
        _requireUnwrapBindings(request);
        EconomicTypes.ExitDecision memory decision =
            IRetailAuthorizationVerifier(authorizationVerifier).consumeExitEntitlement(request);
        if (decision.outcome == EconomicTypes.ExitOutcome.AllowWithCollector) {
            _requireCode(feeCollector, feeCollectorCodeHash);
            if (
                decision.collector != feeCollector || decision.feeScheduleId != unwrapFeeScheduleId
                    || exactUsdGFeeAmount == 0
            ) revert FeeMismatch();
            uint256 collected = IDinoFeeCollector(feeCollector)
                .collectUsdGFee(unwrapFeeScheduleId, EconomicTypes.FeeAction.Unwrap, msg.sender, exactUsdGFeeAmount);
            if (collected != exactUsdGFeeAmount) revert FeeMismatch();
        } else if (decision.outcome == EconomicTypes.ExitOutcome.AllowWithWaiver) {
            if (
                decision.collector != address(0) || decision.feeScheduleId != bytes32(0)
                    || decision.decisionReference == bytes32(0) || exactUsdGFeeAmount != 0
            ) revert FeeMismatch();
        } else {
            revert UnsupportedExitDecision();
        }
        wrappedAsset.burn(msg.sender, request.amount);
        uint256 vaultBefore = _sourceBalance(sourceToken, address(this));
        uint256 walletBefore = _sourceBalance(sourceToken, msg.sender);
        _callExactToken(abi.encodeWithSignature("transfer(address,uint256)", msg.sender, request.amount));
        if (
            _sourceBalance(sourceToken, address(this)) + request.amount != vaultBefore
                || _sourceBalance(sourceToken, msg.sender) != walletBefore + request.amount
        ) revert BalanceDeltaMismatch();
        _requireExactBacking();
        emit Unwrapped(msg.sender, request.entitlementId, request.amount, decision.outcome, decision.feeScheduleId);
        return request.amount;
    }

    function _requireUnwrapBindings(EconomicTypes.ExitRequest calldata request) private view {
        if (
            request.wallet != msg.sender || request.destination != msg.sender
                || request.positionContract != address(this) || request.callingContract != address(this)
                || request.assetContract != sourceToken || request.action != EconomicTypes.ExitAction.Unwrap
                || request.amount == 0
        ) revert InvalidUnwrapBinding();
    }

    function _validateNonzeroConfiguration(Config memory config) private pure {
        if (
            config.sourceToken == address(0) || config.authorizationVerifier == address(0)
                || config.exitPolicy == address(0) || config.feeCollector == address(0)
                || config.approvedRouter == address(0) || config.venueCustodyA == address(0)
                || config.venueCustodyB == address(0) || config.entryPauseAuthority == address(0)
        ) revert EconomicTypes.ZeroAddress();
        if (
            config.assetId == bytes32(0) || config.sourceCodeHash == bytes32(0) || config.verifierCodeHash == bytes32(0)
                || config.exitPolicyCodeHash == bytes32(0) || config.feeCollectorCodeHash == bytes32(0)
                || config.routerCodeHash == bytes32(0) || config.wrapFeeScheduleId == bytes32(0)
                || config.unwrapFeeScheduleId == bytes32(0)
        ) revert InvalidConfiguration();
        if (config.wrapFeeScheduleId == config.unwrapFeeScheduleId) revert InvalidConfiguration();
        address[8] memory addresses = [
            config.sourceToken,
            config.authorizationVerifier,
            config.exitPolicy,
            config.feeCollector,
            config.approvedRouter,
            config.venueCustodyA,
            config.venueCustodyB,
            config.entryPauseAuthority
        ];
        for (uint256 index = 0; index < addresses.length; index++) {
            for (uint256 other = index + 1; other < addresses.length; other++) {
                if (addresses[index] == addresses[other]) revert EconomicTypes.AddressConflict();
            }
        }
    }

    function _requireCode(address target, bytes32 expected) private view {
        bytes32 actual = target.codehash;
        if (actual != expected) revert CodeHashMismatch(target, expected, actual);
    }

    function _requireDependencyBindings(Config memory config) private view {
        IAuthorizationVerifierMetadata verifier = IAuthorizationVerifierMetadata(config.authorizationVerifier);
        IEconomicDependencyMetadata policy = IEconomicDependencyMetadata(config.exitPolicy);
        if (
            verifier.environment() != config.environment || verifier.chainId() != chainId
                || verifier.exitPolicy() != config.exitPolicy || policy.environment() != config.environment
                || policy.chainId() != chainId
        ) revert InvalidConfiguration();
    }

    function _readDecimals(address target) private view returns (uint8 value) {
        (bool ok, bytes memory result) = target.staticcall(abi.encodeWithSignature("decimals()"));
        if (!ok || result.length != 32) revert InvalidTokenResponse();
        uint256 decoded = abi.decode(result, (uint256));
        if (decoded > type(uint8).max) revert InvalidTokenResponse();
        value = uint8(decoded);
    }

    function _sourceBalance(address target, address wallet) private view returns (uint256 value) {
        (bool ok, bytes memory result) = target.staticcall(abi.encodeWithSignature("balanceOf(address)", wallet));
        if (!ok || result.length != 32) revert InvalidTokenResponse();
        value = abi.decode(result, (uint256));
    }

    function _requireExactBacking() private view {
        uint256 sourceBalance = _sourceBalance(sourceToken, address(this));
        uint256 wrappedSupply = wrappedAsset.totalSupply();
        if (sourceBalance != wrappedSupply) revert BackingMismatch(sourceBalance, wrappedSupply);
    }

    function _requireDependencyCode() private view {
        _requireCode(sourceToken, sourceCodeHash);
        _requireCode(authorizationVerifier, verifierCodeHash);
        _requireCode(exitPolicy, exitPolicyCodeHash);
        _requireCode(feeCollector, feeCollectorCodeHash);
        _requireCode(approvedRouter, routerCodeHash);
    }

    function _requireOperationalBacking() private view {
        _requireDependencyCode();
        uint8 currentDecimals = _readDecimals(sourceToken);
        if (currentDecimals != sourceDecimals) revert DecimalsMismatch(sourceDecimals, currentDecimals);
        _requireExactBacking();
    }

    function _requireUnwrapOperationalBacking() private view {
        _requireCode(sourceToken, sourceCodeHash);
        _requireCode(authorizationVerifier, verifierCodeHash);
        _requireCode(exitPolicy, exitPolicyCodeHash);
        uint8 currentDecimals = _readDecimals(sourceToken);
        if (currentDecimals != sourceDecimals) revert DecimalsMismatch(sourceDecimals, currentDecimals);
        _requireExactBacking();
    }

    function _callExactToken(bytes memory callData) private {
        (bool ok, bytes memory result) = sourceToken.call(callData);
        if (!ok) {
            if (result.length == 4 && bytes4(result) == ReentrantCall.selector) revert ReentrantCall();
            revert InvalidTokenResponse();
        }
        if (result.length != 32 || !abi.decode(result, (bool))) revert InvalidTokenResponse();
    }
}
