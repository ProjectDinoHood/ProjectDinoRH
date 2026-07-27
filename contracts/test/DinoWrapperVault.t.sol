// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/DinoWrappedAsset.sol";
import "../src/DinoWrapperVault.sol";
import "../src/EconomicExitPolicy.sol";
import "../src/RetailAuthorizationVerifier.sol";
import "../src/interfaces/IDinoFeeCollector.sol";
import "../src/interfaces/IRetailAuthorizationVerifier.sol";
import "./mocks/MockExactAsset.sol";
import "./mocks/MockCallbackAsset.sol";
import "./mocks/MockFeeOnTransferAsset.sol";
import "./mocks/MockRebasingAsset.sol";

contract VaultDependency {
    EconomicTypes.Environment public constant environment = EconomicTypes.Environment.Testnet;
    uint256 public constant chainId = 46630;
    address public exitPolicy;

    function setExitPolicy(address policy) external {
        exitPolicy = policy;
    }
}

contract MockAuthorizationVerifier is IRetailAuthorizationVerifier {
    EconomicTypes.Environment public constant environment = EconomicTypes.Environment.Testnet;
    uint256 public constant chainId = 46630;
    address public exitPolicy;
    uint256 public callCount;
    uint256 public consumeOrder;
    uint256 public recordOrder;
    bytes32 public consumedAuthorizationId;
    address public consumedWallet;
    uint256 public consumedAmount;
    bytes32 public recordedEntitlementId;
    bool public failConsume;
    bool public failRecord;
    uint256 public exitCallCount;
    bytes32 public consumedExitEntitlementId;
    EconomicTypes.ExitDecision private exitDecision;

    error ConsumeFailed();
    error RecordFailed();

    function setExitPolicy(address policy) external {
        exitPolicy = policy;
    }

    function setFailConsume(bool active) external {
        failConsume = active;
    }

    function setFailRecord(bool active) external {
        failRecord = active;
    }

    function setExitDecision(EconomicTypes.ExitDecision calldata decision) external {
        exitDecision = decision;
    }

    function consumeEntryAuthorization(
        EconomicTypes.EntryAuthorization calldata authorization,
        bytes calldata,
        uint256 requestedAmount
    ) external returns (bytes32 authorizationId) {
        if (failConsume) revert ConsumeFailed();
        callCount += 1;
        consumeOrder = callCount;
        consumedAuthorizationId = authorization.authorizationId;
        consumedWallet = authorization.wallet;
        consumedAmount = requestedAmount;
        return authorization.authorizationId;
    }

    function recordExitEntitlement(bytes32 authorizationId, EconomicTypes.ExitEntitlement calldata entitlement)
        external
        returns (bytes32 entitlementId)
    {
        if (failRecord) revert RecordFailed();
        require(authorizationId == consumedAuthorizationId, "authorization");
        callCount += 1;
        recordOrder = callCount;
        recordedEntitlementId = entitlement.entitlementId;
        return entitlement.entitlementId;
    }

    function consumeExitEntitlement(EconomicTypes.ExitRequest calldata request)
        external
        returns (EconomicTypes.ExitDecision memory decision)
    {
        exitCallCount += 1;
        consumedExitEntitlementId = request.entitlementId;
        return exitDecision;
    }

    function reassignExitEntitlement(bytes32, EconomicTypes.EntitlementReassignment calldata)
        external
        pure
        returns (bytes32)
    {
        revert("unsupported");
    }
}

contract MockFeeCollector is IDinoFeeCollector {
    uint256 public callCount;
    bytes32 public lastFeeScheduleId;
    EconomicTypes.FeeAction public lastAction;
    address public lastPayer;
    uint256 public lastAmount;
    bool public useForcedReturn;
    uint256 public forcedReturn;
    bool public failCollection;

    error CollectionFailed();

    function setForcedReturn(uint256 amount) external {
        useForcedReturn = true;
        forcedReturn = amount;
    }

    function setFailCollection(bool active) external {
        failCollection = active;
    }

    function collectUsdGFee(
        bytes32 feeScheduleId,
        EconomicTypes.FeeAction action,
        address payer,
        uint256 exactUsdGAmount
    ) external returns (uint256 collectedAmount) {
        if (failCollection) revert CollectionFailed();
        callCount += 1;
        lastFeeScheduleId = feeScheduleId;
        lastAction = action;
        lastPayer = payer;
        lastAmount = exactUsdGAmount;
        emit UsdGFeeCollected(feeScheduleId, action, payer, exactUsdGAmount);
        return useForcedReturn ? forcedReturn : exactUsdGAmount;
    }
}

contract MalformedDecimalsAsset {
    fallback() external {
        assembly {
            mstore(0, 18)
            return(1, 31)
        }
    }
}

contract NonzeroBalanceAsset {
    function decimals() external pure returns (uint8) {
        return 18;
    }

    function balanceOf(address) external pure returns (uint256) {
        return 1;
    }
}

contract EmptyReturnAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transferFrom(address, address, uint256) external pure override returns (bool) {
        assembly {
            return(0, 0)
        }
    }
}

contract MalformedReturnAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transferFrom(address, address, uint256) external pure override returns (bool) {
        assembly {
            mstore(0, 1)
            return(1, 31)
        }
    }
}

contract OversizedWrapReturnAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transferFrom(address from, address to, uint256 amount) external override returns (bool) {
        uint256 available = allowance[from][msg.sender];
        require(available >= amount, "allowance");
        allowance[from][msg.sender] = available - amount;
        _move(from, to, amount);
        assembly {
            mstore(0, 1)
            mstore(32, 1)
            return(0, 64)
        }
    }
}

contract RevertingWrapAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transferFrom(address, address, uint256) external pure override returns (bool) {
        revert("source transfer");
    }
}

contract EmptyUnwrapReturnAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transfer(address to, uint256 amount) external override returns (bool) {
        _move(msg.sender, to, amount);
        assembly {
            return(0, 0)
        }
    }
}

contract MalformedUnwrapReturnAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transfer(address to, uint256 amount) external override returns (bool) {
        _move(msg.sender, to, amount);
        assembly {
            mstore(0, 1)
            return(1, 31)
        }
    }
}

contract OversizedUnwrapReturnAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transfer(address to, uint256 amount) external override returns (bool) {
        _move(msg.sender, to, amount);
        assembly {
            mstore(0, 1)
            mstore(32, 1)
            return(0, 64)
        }
    }
}

contract RevertingUnwrapAsset is MockExactAsset {
    constructor() MockExactAsset(18) {}

    function transfer(address, uint256) external pure override returns (bool) {
        revert("source transfer");
    }
}

interface VmVault {
    struct Log {
        bytes32[] topics;
        bytes data;
        address emitter;
    }

    function chainId(uint256 newChainId) external;

    function warp(uint256 newTimestamp) external;

    function addr(uint256 privateKey) external returns (address);

    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);

    function prank(address caller) external;

    function expectRevert(bytes4 selector) external;

    function expectRevert(bytes calldata revertData) external;

    function expectPartialRevert(bytes4 selector) external;

    function expectEmit(bool checkTopic1, bool checkTopic2, bool checkTopic3, bool checkData) external;

    function recordLogs() external;

    function getRecordedLogs() external returns (Log[] memory logs);

    function etch(address target, bytes calldata newRuntimeBytecode) external;
}

contract DinoWrapperVaultTest {
    VmVault private constant vm = VmVault(address(uint160(uint256(keccak256("hevm cheat code")))));

    address private constant WALLET = address(0x1001);
    address private constant ROUTER = address(0x1002);
    address private constant VENUE_A = address(0x1003);
    address private constant VENUE_B = address(0x1004);
    address private constant PAUSE_AUTHORITY = address(0x1005);
    bytes32 private constant ASSET_ID = bytes32(uint256(0x2001));
    bytes32 private constant WRAP_FEE_SCHEDULE = bytes32(uint256(0x2002));
    bytes32 private constant UNWRAP_FEE_SCHEDULE = bytes32(uint256(0x2003));
    uint256 private constant AUTHORIZATION_SIGNER_KEY = 0xB0B;
    uint256 private constant POLICY_SIGNER_KEY = 0xC0C;
    address private constant AUTHORIZATION_CONTROLLER = address(0x5101);
    address private constant POLICY_CONTROLLER = address(0x5102);
    address private constant HOLD_AUTHORITY = address(0x5103);
    address private constant SOURCE_STATE_AUTHORITY = address(0x5104);
    address private constant SAFETY_AUTHORITY = address(0x5105);
    bytes32 private constant POLICY_ID = bytes32(uint256(0x3002));

    struct RealFixture {
        MockExactAsset source;
        MockFeeCollector collector;
        VaultDependency router;
        EconomicExitPolicy policy;
        RetailAuthorizationVerifier verifier;
        DinoWrapperVault vault;
    }

    event Transfer(address indexed from, address indexed to, uint256 amount);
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

    function testWrappedAssetBindsChainVaultRouterAndVenues() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);

        require(token.chainId() == 46630, "chain");
        require(token.vault() == address(this), "vault");
        require(token.approvedRouter() == ROUTER, "router");
        require(token.venueCustodyA() == VENUE_A, "venue a");
        require(token.venueCustodyB() == VENUE_B, "venue b");
        require(token.decimals() == 18, "decimals");

        token.mint(WALLET, 100);
        require(token.totalSupply() == 100, "mint supply");
        require(token.balanceOf(WALLET) == 100, "mint balance");

        token.burn(WALLET, 40);
        require(token.totalSupply() == 60, "burn supply");
        require(token.balanceOf(WALLET) == 60, "burn balance");
    }

    function testWrappedAssetRestrictsMintAndBurnToVault() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        token.mint(WALLET, 100);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrappedAsset.UnauthorizedCaller.selector);
        token.mint(WALLET, 1);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrappedAsset.UnauthorizedCaller.selector);
        token.burn(WALLET, 1);

        require(token.totalSupply() == 100, "supply changed");
        require(token.balanceOf(WALLET) == 100, "balance changed");
    }

    function testWrappedAssetRejectsDirectTransfer() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        token.mint(WALLET, 100);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrappedAsset.UnsupportedMovement.selector);
        token.transfer(address(0x2001), 1);

        require(token.balanceOf(WALLET) == 100, "balance changed");
    }

    function testWrappedAssetApprovesOnlyRouterWithZeroFirstTransition() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrappedAsset.UnsupportedSpender.selector);
        token.approve(address(0x2001), 100);

        vm.prank(WALLET);
        require(token.approve(ROUTER, 100), "approve");
        require(token.allowance(WALLET, ROUTER) == 100, "allowance");

        vm.prank(WALLET);
        vm.expectRevert(DinoWrappedAsset.UnsafeAllowanceTransition.selector);
        token.approve(ROUTER, 50);

        vm.prank(WALLET);
        require(token.approve(ROUTER, 0), "clear");
        vm.prank(WALLET);
        require(token.approve(ROUTER, 50), "reset");
        require(token.allowance(WALLET, ROUTER) == 50, "reset allowance");
    }

    function testWrappedAssetAllowsOnlyRouterAcrossOneApprovedVenueEndpoint() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        token.mint(WALLET, 100);
        vm.prank(WALLET);
        token.approve(ROUTER, 100);

        vm.prank(ROUTER);
        require(token.transferFrom(WALLET, VENUE_A, 60), "sale");
        require(token.balanceOf(WALLET) == 40, "wallet sale");
        require(token.balanceOf(VENUE_A) == 60, "venue sale");
        require(token.allowance(WALLET, ROUTER) == 40, "sale allowance");

        vm.prank(VENUE_A);
        token.approve(ROUTER, 60);
        vm.prank(ROUTER);
        require(token.transferFrom(VENUE_A, WALLET, 25), "purchase");
        require(token.balanceOf(WALLET) == 65, "wallet purchase");
        require(token.balanceOf(VENUE_A) == 35, "venue purchase");
        require(token.totalSupply() == 100, "supply changed");
    }

    function testWrappedAssetRejectsNonRouterMovement() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        token.mint(WALLET, 100);
        vm.prank(WALLET);
        token.approve(ROUTER, 100);

        vm.prank(address(0x2001));
        vm.expectRevert(DinoWrappedAsset.UnauthorizedCaller.selector);
        token.transferFrom(WALLET, VENUE_A, 1);

        require(token.balanceOf(WALLET) == 100, "wallet changed");
        require(token.balanceOf(VENUE_A) == 0, "venue changed");
    }

    function testWrappedAssetRejectsWalletToWalletAndVenueToVenueMovement() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        address otherWallet = address(0x2002);
        token.mint(WALLET, 100);
        token.mint(VENUE_A, 50);
        vm.prank(WALLET);
        token.approve(ROUTER, 100);
        vm.prank(VENUE_A);
        token.approve(ROUTER, 50);

        vm.prank(ROUTER);
        vm.expectRevert(DinoWrappedAsset.UnsupportedMovement.selector);
        token.transferFrom(WALLET, otherWallet, 1);

        vm.prank(ROUTER);
        vm.expectRevert(DinoWrappedAsset.UnsupportedMovement.selector);
        token.transferFrom(VENUE_A, VENUE_B, 1);

        require(token.balanceOf(WALLET) == 100, "wallet changed");
        require(token.balanceOf(VENUE_A) == 50, "venue a changed");
        require(token.balanceOf(VENUE_B) == 0, "venue b changed");
    }

    function testWrappedAssetRejectsStateChangesOnWrongChain() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        vm.chainId(4663);

        vm.expectRevert(
            abi.encodeWithSelector(EconomicTypes.WrongEnvironmentChain.selector, uint256(46630), uint256(4663))
        );
        token.mint(WALLET, 1);

        require(token.totalSupply() == 0, "supply changed");
    }

    function testWrappedAssetRejectsZeroCriticalAddress() external {
        vm.chainId(46630);
        vm.expectRevert(EconomicTypes.ZeroAddress.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(0), ROUTER, VENUE_A, VENUE_B);
        vm.expectRevert(EconomicTypes.ZeroAddress.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), address(0), VENUE_A, VENUE_B);
        vm.expectRevert(EconomicTypes.ZeroAddress.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, address(0), VENUE_B);
        vm.expectRevert(EconomicTypes.ZeroAddress.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, address(0));
    }

    function testWrappedAssetRejectsDuplicateCriticalAddress() external {
        vm.chainId(46630);
        vm.expectRevert(EconomicTypes.AddressConflict.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), address(this), VENUE_A, VENUE_B);
        vm.expectRevert(EconomicTypes.AddressConflict.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, ROUTER, VENUE_B);
        vm.expectRevert(EconomicTypes.AddressConflict.selector);
        new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_A);
    }

    function testWrappedAssetRejectsInvalidMintAndBurn() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);

        vm.expectRevert(DinoWrappedAsset.InvalidMovement.selector);
        token.mint(WALLET, 0);
        vm.expectRevert(DinoWrappedAsset.InvalidMovement.selector);
        token.mint(address(0), 1);
        token.mint(WALLET, 10);
        vm.expectRevert(DinoWrappedAsset.InvalidMovement.selector);
        token.burn(WALLET, 0);
        vm.expectRevert(DinoWrappedAsset.InvalidMovement.selector);
        token.burn(WALLET, 11);

        require(token.balanceOf(WALLET) == 10, "balance changed");
        require(token.totalSupply() == 10, "supply changed");
    }

    function testWrappedAssetEmitsMintAndBurnTransfers() external {
        vm.chainId(46630);
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);

        vm.expectEmit(true, true, false, true);
        emit Transfer(address(0), WALLET, 10);
        token.mint(WALLET, 10);

        vm.expectEmit(true, true, false, true);
        emit Transfer(WALLET, address(0), 4);
        token.burn(WALLET, 4);
    }

    function testVaultBindsExactEnvironmentAssetDependenciesAndWrapper() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        verifier.setExitPolicy(address(exitPolicy));
        DinoWrapperVault.Config memory config = DinoWrapperVault.Config({
            environment: EconomicTypes.Environment.Testnet,
            assetId: ASSET_ID,
            sourceToken: address(source),
            sourceCodeHash: address(source).codehash,
            authorizationVerifier: address(verifier),
            verifierCodeHash: address(verifier).codehash,
            exitPolicy: address(exitPolicy),
            exitPolicyCodeHash: address(exitPolicy).codehash,
            feeCollector: address(collector),
            feeCollectorCodeHash: address(collector).codehash,
            wrapFeeScheduleId: WRAP_FEE_SCHEDULE,
            unwrapFeeScheduleId: UNWRAP_FEE_SCHEDULE,
            approvedRouter: address(router),
            routerCodeHash: address(router).codehash,
            venueCustodyA: VENUE_A,
            venueCustodyB: VENUE_B,
            entryPauseAuthority: PAUSE_AUTHORITY
        });

        DinoWrapperVault vault = new DinoWrapperVault(config);
        DinoWrappedAsset wrapped = vault.wrappedAsset();

        require(vault.environment() == EconomicTypes.Environment.Testnet, "environment");
        require(vault.chainId() == 46630, "chain");
        require(vault.assetId() == ASSET_ID, "asset id");
        require(vault.sourceToken() == address(source), "source");
        require(vault.sourceCodeHash() == address(source).codehash, "source hash");
        require(vault.sourceDecimals() == 18, "decimals");
        require(vault.authorizationVerifier() == address(verifier), "verifier");
        require(vault.verifierCodeHash() == address(verifier).codehash, "verifier hash");
        require(vault.exitPolicy() == address(exitPolicy), "policy");
        require(vault.exitPolicyCodeHash() == address(exitPolicy).codehash, "policy hash");
        require(vault.feeCollector() == address(collector), "collector");
        require(vault.feeCollectorCodeHash() == address(collector).codehash, "collector hash");
        require(vault.wrapFeeScheduleId() == WRAP_FEE_SCHEDULE, "wrap schedule");
        require(vault.unwrapFeeScheduleId() == UNWRAP_FEE_SCHEDULE, "unwrap schedule");
        require(vault.approvedRouter() == address(router), "router");
        require(vault.routerCodeHash() == address(router).codehash, "router hash");
        require(vault.venueCustodyA() == VENUE_A, "venue a");
        require(vault.venueCustodyB() == VENUE_B, "venue b");
        require(vault.entryPauseAuthority() == PAUSE_AUTHORITY, "pause authority");
        require(address(wrapped) != address(0), "wrapped");
        require(wrapped.vault() == address(vault), "wrapped vault");
        require(wrapped.approvedRouter() == address(router), "wrapped router");
        require(wrapped.decimals() == 18, "wrapped decimals");
        require(source.balanceOf(address(vault)) == 0, "source balance");
        require(wrapped.totalSupply() == 0, "wrapped supply");
    }

    function testVaultRejectsZeroConfigurationBinding() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault.Config memory config = _vaultConfig(source, verifier, exitPolicy, collector, router);

        config.assetId = bytes32(0);
        vm.expectRevert(DinoWrapperVault.InvalidConfiguration.selector);
        new DinoWrapperVault(config);
        config.assetId = ASSET_ID;
        config.sourceCodeHash = bytes32(0);
        vm.expectRevert(DinoWrapperVault.InvalidConfiguration.selector);
        new DinoWrapperVault(config);
        config.sourceCodeHash = address(source).codehash;
        config.wrapFeeScheduleId = bytes32(0);
        vm.expectRevert(DinoWrapperVault.InvalidConfiguration.selector);
        new DinoWrapperVault(config);
        config.wrapFeeScheduleId = WRAP_FEE_SCHEDULE;
        config.entryPauseAuthority = address(0);
        vm.expectRevert(EconomicTypes.ZeroAddress.selector);
        new DinoWrapperVault(config);
    }

    function testVaultRejectsDuplicateCriticalBindings() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault.Config memory config = _vaultConfig(source, verifier, exitPolicy, collector, router);

        config.authorizationVerifier = address(source);
        config.verifierCodeHash = address(source).codehash;
        vm.expectRevert(EconomicTypes.AddressConflict.selector);
        new DinoWrapperVault(config);
        config.authorizationVerifier = address(verifier);
        config.verifierCodeHash = address(verifier).codehash;
        config.venueCustodyB = VENUE_A;
        vm.expectRevert(EconomicTypes.AddressConflict.selector);
        new DinoWrapperVault(config);
        config.venueCustodyB = VENUE_B;
        config.unwrapFeeScheduleId = WRAP_FEE_SCHEDULE;
        vm.expectRevert(DinoWrapperVault.InvalidConfiguration.selector);
        new DinoWrapperVault(config);
    }

    function testVaultRejectsMissingOrMismatchedDependencyCode() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault.Config memory config = _vaultConfig(source, verifier, exitPolicy, collector, router);

        config.sourceCodeHash = bytes32(uint256(1));
        vm.expectPartialRevert(DinoWrapperVault.CodeHashMismatch.selector);
        new DinoWrapperVault(config);
        config.sourceCodeHash = address(source).codehash;
        config.routerCodeHash = bytes32(uint256(2));
        vm.expectPartialRevert(DinoWrapperVault.CodeHashMismatch.selector);
        new DinoWrapperVault(config);
        config.routerCodeHash = address(router).codehash;
        config.authorizationVerifier = address(0x3001);
        config.verifierCodeHash = bytes32(uint256(3));
        vm.expectPartialRevert(DinoWrapperVault.CodeHashMismatch.selector);
        new DinoWrapperVault(config);
    }

    function testVaultRejectsVerifierBoundToDifferentExitPolicy() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        EconomicExitPolicy verifierPolicy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, address(0x4001), address(0x4002));
        EconomicExitPolicy configuredPolicy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, address(0x4003), address(0x4004));
        RetailAuthorizationVerifier verifier = new RetailAuthorizationVerifier(
            EconomicTypes.Environment.Testnet, address(0x4005), address(0x4006), verifierPolicy
        );
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault.Config memory config = _rawVaultConfigAddresses(
            source, address(verifier), address(configuredPolicy), address(collector), address(router)
        );

        vm.expectRevert(DinoWrapperVault.InvalidConfiguration.selector);
        new DinoWrapperVault(config);
    }

    function testVaultRejectsMalformedSourceDecimals() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        MalformedDecimalsAsset malformed = new MalformedDecimalsAsset();
        DinoWrapperVault.Config memory config = _vaultConfig(source, verifier, exitPolicy, collector, router);
        config.sourceToken = address(malformed);
        config.sourceCodeHash = address(malformed).codehash;

        vm.expectRevert(DinoWrapperVault.InvalidTokenResponse.selector);
        new DinoWrapperVault(config);
    }

    function testVaultRejectsNonzeroOpeningBacking() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        NonzeroBalanceAsset nonzero = new NonzeroBalanceAsset();
        DinoWrapperVault.Config memory config = _vaultConfig(source, verifier, exitPolicy, collector, router);
        config.sourceToken = address(nonzero);
        config.sourceCodeHash = address(nonzero).codehash;

        vm.expectPartialRevert(DinoWrapperVault.BackingMismatch.selector);
        new DinoWrapperVault(config);
    }

    function testVaultEntryPauseHasOneBoundedAuthority() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(_vaultConfig(source, verifier, exitPolicy, collector, router));

        vm.expectRevert(DinoWrapperVault.UnauthorizedRole.selector);
        vault.setEntryPaused(true);

        vm.expectEmit(false, false, false, true);
        emit EntryPauseChanged(false, true);
        vm.prank(PAUSE_AUTHORITY);
        vault.setEntryPaused(true);
        require(vault.entryPaused(), "not paused");

        vm.prank(PAUSE_AUTHORITY);
        vm.expectRevert(DinoWrapperVault.InvalidTransition.selector);
        vault.setEntryPaused(true);

        vm.expectEmit(false, false, false, true);
        emit EntryPauseChanged(true, false);
        vm.prank(PAUSE_AUTHORITY);
        vault.setEntryPaused(false);
        require(!vault.entryPaused(), "still paused");
    }

    function testVaultEntryPauseRejectsWrongChain() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(_vaultConfig(source, verifier, exitPolicy, collector, router));
        vm.chainId(4663);

        vm.prank(PAUSE_AUTHORITY);
        vm.expectRevert(
            abi.encodeWithSelector(EconomicTypes.WrongEnvironmentChain.selector, uint256(46630), uint256(4663))
        );
        vault.setEntryPaused(true);
        require(!vault.entryPaused(), "pause changed");
    }

    function testWrapConsumesAuthorizationCollectsFeeBacksMintAndRecordsExitAtomically() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        DinoWrappedAsset wrapped = vault.wrappedAsset();
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        EconomicTypes.EntryAuthorization memory authorization = _wrapAuthorization(vault, source, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _unwrapEntitlement(vault, source, 100);

        vm.recordLogs();
        vm.prank(WALLET);
        uint256 wrappedAmount = vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        VmVault.Log[] memory logs = vm.getRecordedLogs();
        bool foundWrappedEvent;
        bytes32 wrappedEventTopic = keccak256("Wrapped(address,bytes32,bytes32,uint256,bytes32)");
        for (uint256 index = 0; index < logs.length; index++) {
            if (logs[index].emitter == address(vault) && logs[index].topics[0] == wrappedEventTopic) {
                require(address(uint160(uint256(logs[index].topics[1]))) == WALLET, "event wallet");
                require(logs[index].topics[2] == authorization.authorizationId, "event authorization");
                require(logs[index].topics[3] == entitlement.entitlementId, "event entitlement");
                (uint256 eventAmount, bytes32 eventSchedule) = abi.decode(logs[index].data, (uint256, bytes32));
                require(eventAmount == 100, "event amount");
                require(eventSchedule == WRAP_FEE_SCHEDULE, "event schedule");
                foundWrappedEvent = true;
            }
        }
        require(foundWrappedEvent, "wrapped event");

        require(wrappedAmount == 100, "wrapped amount");
        require(source.balanceOf(WALLET) == 0, "wallet source");
        require(source.balanceOf(address(vault)) == 100, "vault source");
        require(wrapped.balanceOf(WALLET) == 100, "wallet wrapped");
        require(wrapped.totalSupply() == 100, "wrapped supply");
        require(verifier.consumedAuthorizationId() == authorization.authorizationId, "authorization id");
        require(verifier.consumedWallet() == WALLET, "authorization wallet");
        require(verifier.consumedAmount() == 100, "authorization amount");
        require(verifier.recordedEntitlementId() == entitlement.entitlementId, "entitlement id");
        require(verifier.consumeOrder() < verifier.recordOrder(), "verifier order");
        require(collector.lastFeeScheduleId() == WRAP_FEE_SCHEDULE, "fee schedule");
        require(collector.lastAction() == EconomicTypes.FeeAction.Wrap, "fee action");
        require(collector.lastPayer() == WALLET, "fee payer");
        require(collector.lastAmount() == 5, "fee amount");
    }

    function testWrapRejectsReplayThroughRealVerifier() external {
        RealFixture memory fixture = _deployRealFixture();
        EconomicTypes.EntryAuthorization memory authorization = _realAuthorization(fixture, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _realEntitlement(fixture, 100);
        bytes memory signature = _signAuthorization(fixture.verifier, authorization);
        _fundApproveAndWrap(fixture, authorization, signature, entitlement, 100);

        vm.prank(WALLET);
        vm.expectRevert(RetailAuthorizationVerifier.AuthorizationReplay.selector);
        fixture.vault.wrap(authorization, signature, 100, 5, entitlement);

        require(
            fixture.verifier.remainingExitAmount(entitlement.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "entitlement changed"
        );
        require(fixture.collector.callCount() == 1, "fee changed");
        require(fixture.source.balanceOf(address(fixture.vault)) == 100, "source changed");
        require(fixture.vault.wrappedAsset().totalSupply() == 100, "supply changed");
    }

    function testWrapRejectsWrongWalletActionAssetTargetAmountAndEntitlement() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        EconomicTypes.EntryAuthorization memory authorization = _wrapAuthorization(vault, source, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _unwrapEntitlement(vault, source, 100);

        authorization.wallet = address(0x4001);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        authorization.wallet = WALLET;
        authorization.chainId = 4663;
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        authorization.chainId = 46630;
        authorization.action = EconomicTypes.EntryAction.Swap;
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        authorization.action = EconomicTypes.EntryAction.Wrap;
        authorization.assetId = bytes32(uint256(0x4002));
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        authorization.assetId = ASSET_ID;
        authorization.assetContract = address(router);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        authorization.assetContract = address(source);
        authorization.targetContract = address(0x4003);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        authorization.targetContract = address(vault);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 0, 5, entitlement);
        entitlement.wallet = address(0x4004);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        entitlement.wallet = WALLET;
        entitlement.assetId = bytes32(uint256(0x4005));
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        entitlement.assetId = ASSET_ID;
        entitlement.positionContract = address(0x4006);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
        entitlement.positionContract = address(vault);
        entitlement.actionLimits[0].maximumAmount = 99;
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidWrapBinding.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);

        require(verifier.callCount() == 0, "verifier called");
        require(collector.callCount() == 0, "collector called");
        require(source.balanceOf(WALLET) == 100, "source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testEntryPauseBlocksWrapBeforeDependencyCalls() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        EconomicTypes.EntryAuthorization memory authorization = _wrapAuthorization(vault, source, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _unwrapEntitlement(vault, source, 100);
        vm.prank(PAUSE_AUTHORITY);
        vault.setEntryPaused(true);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.EntryPaused.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);

        require(verifier.callCount() == 0, "verifier called");
        require(collector.callCount() == 0, "collector called");
        require(source.balanceOf(WALLET) == 100, "source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testWrapRejectsZeroOrWrongCollectorAmount() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        EconomicTypes.EntryAuthorization memory authorization = _wrapAuthorization(vault, source, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _unwrapEntitlement(vault, source, 100);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.FeeMismatch.selector);
        vault.wrap(authorization, hex"1234", 100, 0, entitlement);

        collector.setForcedReturn(4);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.FeeMismatch.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);

        require(verifier.callCount() == 0, "verifier state retained");
        require(collector.callCount() == 0, "collector state retained");
        require(source.balanceOf(WALLET) == 100, "source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testWrapRollsBackConsumedAuthorizationWhenFeeCollectionFails() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        collector.setFailCollection(true);

        vm.prank(WALLET);
        vm.expectRevert(MockFeeCollector.CollectionFailed.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));

        require(verifier.callCount() == 0, "authorization retained");
        require(collector.callCount() == 0, "collector retained");
        require(source.balanceOf(WALLET) == 100, "source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testWrapRollsBackFeeAndSourceMovementWhenEntitlementRecordingFails() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        verifier.setFailRecord(true);

        vm.prank(WALLET);
        vm.expectRevert(MockAuthorizationVerifier.RecordFailed.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));

        require(verifier.callCount() == 0, "verifier retained");
        require(collector.callCount() == 0, "collector retained");
        require(source.balanceOf(WALLET) == 100, "wallet source changed");
        require(source.balanceOf(address(vault)) == 0, "vault source changed");
        require(vault.wrappedAsset().balanceOf(WALLET) == 0, "wrapped changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testWrapRejectsWrongChainBeforeVerifierAccess() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        verifier.setFailConsume(true);
        EconomicTypes.EntryAuthorization memory authorization = _wrapAuthorization(vault, source, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _unwrapEntitlement(vault, source, 100);
        vm.chainId(4663);

        vm.prank(WALLET);
        vm.expectRevert(
            abi.encodeWithSelector(EconomicTypes.WrongEnvironmentChain.selector, uint256(46630), uint256(4663))
        );
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);
    }

    function testWrapRejectsFeeOnTransferWithoutMintOrConsumption() external {
        vm.chainId(46630);
        MockFeeOnTransferAsset source = new MockFeeOnTransferAsset(18, 100);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.BalanceDeltaMismatch.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));

        require(verifier.callCount() == 0, "verifier retained");
        require(collector.callCount() == 0, "collector retained");
        require(source.balanceOf(WALLET) == 100, "source changed");
        require(source.balanceOf(address(vault)) == 0, "vault source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testWrapRejectsDirectDonationBeforeDependencyAccess() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        source.mint(address(vault), 1);
        verifier.setFailConsume(true);

        vm.prank(WALLET);
        vm.expectPartialRevert(DinoWrapperVault.BackingMismatch.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
    }

    function testWrapRejectsSourceCallbackReentrancyAtomically() external {
        vm.chainId(46630);
        MockCallbackAsset source = new MockCallbackAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        EconomicTypes.EntryAuthorization memory authorization = _wrapAuthorization(vault, source, 100);
        EconomicTypes.ExitEntitlement memory entitlement = _unwrapEntitlement(vault, source, 100);
        source.configureCallback(
            address(vault), abi.encodeCall(vault.wrap, (authorization, hex"1234", 100, 5, entitlement))
        );

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.ReentrantCall.selector);
        vault.wrap(authorization, hex"1234", 100, 5, entitlement);

        require(verifier.callCount() == 0, "verifier retained");
        require(collector.callCount() == 0, "collector retained");
        require(source.balanceOf(WALLET) == 100, "source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function testWrapRejectsEmptyAndMalformedSourceReturn() external {
        vm.chainId(46630);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        EmptyReturnAsset empty = new EmptyReturnAsset();
        DinoWrapperVault emptyVault = new DinoWrapperVault(
            _vaultConfigAddresses(empty, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        empty.mint(WALLET, 100);
        vm.prank(WALLET);
        empty.approve(address(emptyVault), 100);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidTokenResponse.selector);
        emptyVault.wrap(
            _wrapAuthorization(emptyVault, empty, 100), hex"1234", 100, 5, _unwrapEntitlement(emptyVault, empty, 100)
        );

        MalformedReturnAsset malformed = new MalformedReturnAsset();
        DinoWrapperVault malformedVault = new DinoWrapperVault(
            _vaultConfigAddresses(
                malformed, address(verifier), address(exitPolicy), address(collector), address(router)
            )
        );
        malformed.mint(WALLET, 100);
        vm.prank(WALLET);
        malformed.approve(address(malformedVault), 100);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidTokenResponse.selector);
        malformedVault.wrap(
            _wrapAuthorization(malformedVault, malformed, 100),
            hex"1234",
            100,
            5,
            _unwrapEntitlement(malformedVault, malformed, 100)
        );
    }

    function testWrapRejectsFalseRevertingAndOversizedSourceReturn() external {
        _assertWrapTokenFailure(new MockExactAsset(18), true);
        _assertWrapTokenFailure(new RevertingWrapAsset(), false);
        _assertWrapTokenFailure(new OversizedWrapReturnAsset(), false);
    }

    function testWrapRejectsSourceDecimalsDriftBeforeDependencyAccess() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.setDecimals(6);
        verifier.setFailConsume(true);

        vm.prank(WALLET);
        vm.expectPartialRevert(DinoWrapperVault.DecimalsMismatch.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
    }

    function testWrapRejectsDependencyCodeDriftBeforeDependencyAccess() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        verifier.setFailConsume(true);
        vm.etch(address(router), hex"60006000fd");

        vm.prank(WALLET);
        vm.expectPartialRevert(DinoWrapperVault.CodeHashMismatch.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
    }

    function testEntryPauseRejectsDependencyDriftAndBackingMismatch() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(_vaultConfig(source, verifier, exitPolicy, collector, router));
        vm.etch(address(router), hex"60006000fd");

        vm.prank(PAUSE_AUTHORITY);
        vm.expectPartialRevert(DinoWrapperVault.CodeHashMismatch.selector);
        vault.setEntryPaused(true);
    }

    function testStateChangeRejectsRebasedBacking() external {
        vm.chainId(46630);
        MockRebasingAsset source = new MockRebasingAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(_vaultConfig(source, verifier, exitPolicy, collector, router));
        source.rebase(address(vault), 1);

        vm.prank(PAUSE_AUTHORITY);
        vm.expectPartialRevert(DinoWrapperVault.BackingMismatch.selector);
        vault.setEntryPaused(true);
    }

    function testUnwrapConsumesSameWalletExitCollectsApprovedFeeBurnsAndReturnsExactSource() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: address(collector),
                feeScheduleId: UNWRAP_FEE_SCHEDULE,
                decisionReference: bytes32(uint256(0x5001))
            })
        );
        EconomicTypes.ExitRequest memory request = _exitRequest(vault, source, 100);

        vm.recordLogs();
        vm.prank(WALLET);
        uint256 sourceAmount = vault.unwrap(request, 3);
        VmVault.Log[] memory logs = vm.getRecordedLogs();
        bool foundUnwrappedEvent;
        bytes32 unwrappedEventTopic = keccak256("Unwrapped(address,bytes32,uint256,uint8,bytes32)");
        for (uint256 index = 0; index < logs.length; index++) {
            if (logs[index].emitter == address(vault) && logs[index].topics[0] == unwrappedEventTopic) {
                require(address(uint160(uint256(logs[index].topics[1]))) == WALLET, "event wallet");
                require(logs[index].topics[2] == request.entitlementId, "event entitlement");
                (uint256 eventAmount, EconomicTypes.ExitOutcome eventOutcome, bytes32 eventSchedule) =
                    abi.decode(logs[index].data, (uint256, EconomicTypes.ExitOutcome, bytes32));
                require(eventAmount == 100, "event amount");
                require(eventOutcome == EconomicTypes.ExitOutcome.AllowWithCollector, "event outcome");
                require(eventSchedule == UNWRAP_FEE_SCHEDULE, "event schedule");
                foundUnwrappedEvent = true;
            }
        }
        require(foundUnwrappedEvent, "unwrapped event");

        require(sourceAmount == 100, "source amount");
        require(verifier.exitCallCount() == 1, "exit calls");
        require(verifier.consumedExitEntitlementId() == request.entitlementId, "entitlement");
        require(collector.callCount() == 2, "collector calls");
        require(collector.lastAction() == EconomicTypes.FeeAction.Unwrap, "fee action");
        require(collector.lastPayer() == WALLET, "fee payer");
        require(collector.lastAmount() == 3, "fee amount");
        require(source.balanceOf(WALLET) == 100, "wallet source");
        require(source.balanceOf(address(vault)) == 0, "vault source");
        require(vault.wrappedAsset().balanceOf(WALLET) == 0, "wallet wrapped");
        require(vault.wrappedAsset().totalSupply() == 0, "wrapped supply");
    }

    function testUnwrapAcceptsOnlyVerifierApprovedWaiverWithZeroFee() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithWaiver,
                collector: address(0),
                feeScheduleId: bytes32(0),
                decisionReference: bytes32(uint256(0x5002))
            })
        );
        vm.prank(PAUSE_AUTHORITY);
        vault.setEntryPaused(true);

        vm.prank(WALLET);
        uint256 sourceAmount = vault.unwrap(_exitRequest(vault, source, 100), 0);

        require(sourceAmount == 100, "source amount");
        require(collector.callCount() == 1, "unexpected unwrap fee");
        require(source.balanceOf(WALLET) == 100, "wallet source");
        require(vault.wrappedAsset().totalSupply() == 0, "wrapped supply");
    }

    function testUnwrapRestoresEntitlementFeeAndBurnWhenSourceTransferFails() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: address(collector),
                feeScheduleId: UNWRAP_FEE_SCHEDULE,
                decisionReference: bytes32(uint256(0x5003))
            })
        );
        source.setPaused(true);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidTokenResponse.selector);
        vault.unwrap(_exitRequest(vault, source, 100), 3);

        require(verifier.exitCallCount() == 0, "exit retained");
        require(collector.callCount() == 1, "fee retained");
        require(source.balanceOf(address(vault)) == 100, "source changed");
        require(vault.wrappedAsset().balanceOf(WALLET) == 100, "wrapped changed");
        require(vault.wrappedAsset().totalSupply() == 100, "supply changed");
    }

    function testUnwrapRejectsWrongCollectorScheduleAndImplicitWaiver() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        EconomicTypes.ExitRequest memory request = _exitRequest(vault, source, 100);

        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: address(0x5401),
                feeScheduleId: UNWRAP_FEE_SCHEDULE,
                decisionReference: bytes32(uint256(0x5402))
            })
        );
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.FeeMismatch.selector);
        vault.unwrap(request, 3);

        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: address(collector),
                feeScheduleId: bytes32(uint256(0x5403)),
                decisionReference: bytes32(uint256(0x5404))
            })
        );
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.FeeMismatch.selector);
        vault.unwrap(request, 3);

        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithWaiver,
                collector: address(0),
                feeScheduleId: bytes32(0),
                decisionReference: bytes32(0)
            })
        );
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.FeeMismatch.selector);
        vault.unwrap(request, 0);

        _assertMockUnwrapStateUnchanged(source, verifier, collector, vault);
    }

    function testUnwrapPreservesEntitlementWhenCollectorFails() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: address(collector),
                feeScheduleId: UNWRAP_FEE_SCHEDULE,
                decisionReference: bytes32(uint256(0x5405))
            })
        );
        collector.setFailCollection(true);

        vm.prank(WALLET);
        vm.expectRevert(MockFeeCollector.CollectionFailed.selector);
        vault.unwrap(_exitRequest(vault, source, 100), 3);

        _assertMockUnwrapStateUnchanged(source, verifier, collector, vault);
    }

    function testUnwrapRejectsFalseRevertingOversizedAndMalformedSourceResponses() external {
        _assertUnwrapTokenFailure(new MockExactAsset(18), true);
        _assertUnwrapTokenFailure(new RevertingUnwrapAsset(), false);
        _assertUnwrapTokenFailure(new EmptyUnwrapReturnAsset(), false);
        _assertUnwrapTokenFailure(new MalformedUnwrapReturnAsset(), false);
        _assertUnwrapTokenFailure(new OversizedUnwrapReturnAsset(), false);
    }

    function testUnwrapRejectsBackingDisagreementBeforeEntitlementConsumption() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        source.mint(address(vault), 1);

        vm.prank(WALLET);
        vm.expectPartialRevert(DinoWrapperVault.BackingMismatch.selector);
        vault.unwrap(_exitRequest(vault, source, 100), 3);

        require(verifier.exitCallCount() == 0, "verifier called");
        require(collector.callCount() == 1, "fee changed");
        require(vault.wrappedAsset().balanceOf(WALLET) == 100, "wrapped changed");
        require(vault.wrappedAsset().totalSupply() == 100, "supply changed");
    }

    function testApprovedWaiverUnwrapSurvivesCollectorAndRouterCodeOutage() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithWaiver,
                collector: address(0),
                feeScheduleId: bytes32(0),
                decisionReference: bytes32(uint256(0x5004))
            })
        );
        vm.etch(address(collector), hex"60006000fd");
        vm.etch(address(router), hex"60006000fd");

        vm.prank(WALLET);
        vault.unwrap(_exitRequest(vault, source, 100), 0);

        require(source.balanceOf(WALLET) == 100, "wallet source");
        require(vault.wrappedAsset().totalSupply() == 0, "wrapped supply");
    }

    function testEntryPauseDoesNotBlockValidSameWalletUnwrap() external {
        RealFixture memory fixture = _deployRealFixture();
        EconomicTypes.ExitEntitlement memory entitlement = _recordRealExit(fixture, 100);
        vm.prank(PAUSE_AUTHORITY);
        fixture.vault.setEntryPaused(true);

        vm.prank(WALLET);
        fixture.vault.unwrap(_realExitRequest(fixture, entitlement.entitlementId, 100), 3);

        require(fixture.source.balanceOf(WALLET) == 100, "wallet source");
        require(fixture.vault.wrappedAsset().totalSupply() == 0, "wrapped supply");
    }

    function testSignerRevocationDoesNotBlockRecordedSameWalletUnwrap() external {
        RealFixture memory fixture = _deployRealFixture();
        EconomicTypes.ExitEntitlement memory entitlement = _recordRealExit(fixture, 100);
        vm.prank(AUTHORIZATION_CONTROLLER);
        fixture.verifier.setAuthorizationSigner(address(0));

        vm.prank(WALLET);
        fixture.vault.unwrap(_realExitRequest(fixture, entitlement.entitlementId, 100), 3);

        require(fixture.source.balanceOf(WALLET) == 100, "wallet source");
        require(fixture.vault.wrappedAsset().totalSupply() == 0, "wrapped supply");
    }

    function testExplicitHoldSourceRestrictionPauseAndUnsafeStateBlockWithoutConsumption() external {
        _assertRealIncidentBlocked(EconomicTypes.ExitOutcome.ExplicitHold);
        _assertRealIncidentBlocked(EconomicTypes.ExitOutcome.SourceRestriction);
        _assertRealIncidentBlocked(EconomicTypes.ExitOutcome.SourcePause);
        _assertRealIncidentBlocked(EconomicTypes.ExitOutcome.UnsafeUnwind);
    }

    function testUnwrapRejectsWrongWalletDestinationPositionAssetActionAndCaller() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        EconomicTypes.ExitRequest memory request = _exitRequest(vault, source, 1);

        request.wallet = address(0x6001);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidUnwrapBinding.selector);
        vault.unwrap(request, 1);
        request.wallet = WALLET;
        request.destination = address(0x6002);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidUnwrapBinding.selector);
        vault.unwrap(request, 1);
        request.destination = WALLET;
        request.positionContract = address(0x6003);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidUnwrapBinding.selector);
        vault.unwrap(request, 1);
        request.positionContract = address(vault);
        request.assetContract = address(router);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidUnwrapBinding.selector);
        vault.unwrap(request, 1);
        request.assetContract = address(source);
        request.action = EconomicTypes.ExitAction.Claim;
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidUnwrapBinding.selector);
        vault.unwrap(request, 1);
        request.action = EconomicTypes.ExitAction.Unwrap;
        request.callingContract = address(0x6004);
        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidUnwrapBinding.selector);
        vault.unwrap(request, 1);

        require(verifier.exitCallCount() == 0, "verifier called");
    }

    function testFuzzWrapUnwrapPreservesExactBacking(uint96 rawAmount) external {
        vm.chainId(46630);
        uint256 amount = uint256(rawAmount) + 1;
        MockExactAsset source = new MockExactAsset(18);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, amount);
        vm.prank(WALLET);
        source.approve(address(vault), amount);
        vm.prank(WALLET);
        vault.wrap(
            _wrapAuthorization(vault, source, amount), hex"1234", amount, 5, _unwrapEntitlement(vault, source, amount)
        );
        require(source.balanceOf(address(vault)) == vault.wrappedAsset().totalSupply(), "wrap backing");
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithWaiver,
                collector: address(0),
                feeScheduleId: bytes32(0),
                decisionReference: bytes32(uint256(0x7001))
            })
        );
        vm.prank(WALLET);
        vault.unwrap(_exitRequest(vault, source, amount), 0);
        require(source.balanceOf(address(vault)) == vault.wrappedAsset().totalSupply(), "unwrap backing");
        require(vault.wrappedAsset().totalSupply() == 0, "supply");
        require(source.balanceOf(WALLET) == amount, "wallet source");
    }

    function testFuzzRouterVenueRoundTripPreservesSupply(uint96 rawAmount) external {
        vm.chainId(46630);
        uint256 amount = uint256(rawAmount) + 1;
        DinoWrappedAsset token =
            new DinoWrappedAsset(EconomicTypes.Environment.Testnet, 18, address(this), ROUTER, VENUE_A, VENUE_B);
        token.mint(WALLET, amount);
        vm.prank(WALLET);
        token.approve(ROUTER, amount);
        vm.prank(ROUTER);
        token.transferFrom(WALLET, VENUE_A, amount);
        vm.prank(VENUE_A);
        token.approve(ROUTER, amount);
        vm.prank(ROUTER);
        token.transferFrom(VENUE_A, WALLET, amount);

        require(token.totalSupply() == amount, "supply changed");
        require(token.balanceOf(WALLET) == amount, "wallet balance");
        require(token.balanceOf(VENUE_A) == 0, "venue balance");
    }

    function testVaultAndWrappedAssetExposeNoUpgradeGenericExecutionWithdrawalOrHiddenMint() external {
        vm.chainId(46630);
        MockExactAsset source = new MockExactAsset(18);
        VaultDependency verifier = new VaultDependency();
        VaultDependency exitPolicy = new VaultDependency();
        VaultDependency collector = new VaultDependency();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(_vaultConfig(source, verifier, exitPolicy, collector, router));
        bytes[8] memory calls = [
            abi.encodeWithSignature("upgradeTo(address)", address(0x7001)),
            abi.encodeWithSignature("execute(address,bytes)", address(0x7002), hex"00"),
            abi.encodeWithSignature("withdraw(address,uint256)", address(0x7003), 1),
            abi.encodeWithSignature("recover(address,uint256)", address(source), 1),
            abi.encodeWithSignature("delegate(address,bytes)", address(0x7004), hex"00"),
            abi.encodeWithSignature("mint(address,uint256)", WALLET, 1),
            abi.encodeWithSignature("setFee(bytes32,uint256)", WRAP_FEE_SCHEDULE, 1),
            abi.encodeWithSignature("setRouter(address)", address(0x7005))
        ];
        for (uint256 index = 0; index < calls.length; index++) {
            (bool ok,) = address(vault).call(calls[index]);
            require(!ok, "vault selector exposed");
        }
        (bool wrappedMintOk,) =
            address(vault.wrappedAsset()).call(abi.encodeWithSignature("mint(address,uint256)", WALLET, 1));
        require(!wrappedMintOk, "wrapped hidden mint");
    }

    function _vaultConfig(
        MockExactAsset source,
        VaultDependency verifier,
        VaultDependency exitPolicy,
        VaultDependency collector,
        VaultDependency router
    ) private returns (DinoWrapperVault.Config memory) {
        verifier.setExitPolicy(address(exitPolicy));
        return
            _rawVaultConfigAddresses(
                source, address(verifier), address(exitPolicy), address(collector), address(router)
            );
    }

    function _rawVaultConfigAddresses(
        MockExactAsset source,
        address verifier,
        address exitPolicy,
        address collector,
        address router
    ) private view returns (DinoWrapperVault.Config memory) {
        return DinoWrapperVault.Config({
            environment: EconomicTypes.Environment.Testnet,
            assetId: ASSET_ID,
            sourceToken: address(source),
            sourceCodeHash: address(source).codehash,
            authorizationVerifier: address(verifier),
            verifierCodeHash: address(verifier).codehash,
            exitPolicy: address(exitPolicy),
            exitPolicyCodeHash: address(exitPolicy).codehash,
            feeCollector: address(collector),
            feeCollectorCodeHash: address(collector).codehash,
            wrapFeeScheduleId: WRAP_FEE_SCHEDULE,
            unwrapFeeScheduleId: UNWRAP_FEE_SCHEDULE,
            approvedRouter: address(router),
            routerCodeHash: address(router).codehash,
            venueCustodyA: VENUE_A,
            venueCustodyB: VENUE_B,
            entryPauseAuthority: PAUSE_AUTHORITY
        });
    }

    function _vaultConfigAddresses(
        MockExactAsset source,
        address verifier,
        address exitPolicy,
        address collector,
        address router
    ) private returns (DinoWrapperVault.Config memory) {
        MockAuthorizationVerifier(verifier).setExitPolicy(exitPolicy);
        return _rawVaultConfigAddresses(source, verifier, exitPolicy, collector, router);
    }

    function _wrapAuthorization(DinoWrapperVault vault, MockExactAsset source, uint256 amount)
        private
        view
        returns (EconomicTypes.EntryAuthorization memory)
    {
        return EconomicTypes.EntryAuthorization({
            authorizationId: bytes32(uint256(0x3001)),
            wallet: WALLET,
            chainId: 46630,
            policyId: bytes32(uint256(0x3002)),
            providerId: bytes32(uint256(0x3003)),
            action: EconomicTypes.EntryAction.Wrap,
            assetId: ASSET_ID,
            assetContract: address(source),
            targetContract: address(vault),
            maximumAmount: amount,
            nonce: 1,
            issuedAt: block.timestamp,
            validFrom: block.timestamp,
            expiresAt: block.timestamp + 1 days,
            schemaVersion: bytes32("1.0.0")
        });
    }

    function _unwrapEntitlement(DinoWrapperVault vault, MockExactAsset source, uint256 amount)
        private
        view
        returns (EconomicTypes.ExitEntitlement memory entitlement)
    {
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit({
            action: EconomicTypes.ExitAction.Unwrap, assetContract: address(source), maximumAmount: amount
        });
        entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(0x3004)),
            wallet: WALLET,
            chainId: 46630,
            assetId: ASSET_ID,
            assetContract: address(source),
            positionContract: address(vault),
            actionLimits: limits,
            exitPolicyId: bytes32(uint256(0x3002)),
            recordedAt: block.timestamp,
            expiresAt: block.timestamp + 1 days,
            schemaVersion: bytes32("1.0.0")
        });
    }

    function _exitRequest(DinoWrapperVault vault, MockExactAsset source, uint256 amount)
        private
        pure
        returns (EconomicTypes.ExitRequest memory)
    {
        return EconomicTypes.ExitRequest({
            entitlementId: bytes32(uint256(0x3004)),
            wallet: WALLET,
            destination: WALLET,
            positionContract: address(vault),
            assetContract: address(source),
            action: EconomicTypes.ExitAction.Unwrap,
            amount: amount,
            exitPolicyId: bytes32(uint256(0x3002)),
            callingContract: address(vault)
        });
    }

    function _deployRealFixture() private returns (RealFixture memory fixture) {
        vm.chainId(46630);
        vm.warp(120);
        fixture.source = new MockExactAsset(18);
        fixture.collector = new MockFeeCollector();
        fixture.router = new VaultDependency();
        fixture.policy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(POLICY_SIGNER_KEY), POLICY_CONTROLLER);
        fixture.verifier = new RetailAuthorizationVerifier(
            EconomicTypes.Environment.Testnet,
            vm.addr(AUTHORIZATION_SIGNER_KEY),
            AUTHORIZATION_CONTROLLER,
            fixture.policy
        );
        fixture.vault = new DinoWrapperVault(
            _rawVaultConfigAddresses(
                fixture.source,
                address(fixture.verifier),
                address(fixture.policy),
                address(fixture.collector),
                address(fixture.router)
            )
        );
        EconomicExitPolicy.PolicyManifest memory manifest = EconomicExitPolicy.PolicyManifest({
            policyId: POLICY_ID,
            policyEpoch: 1,
            chainId: 46630,
            policyContract: address(fixture.policy),
            wrapperPositionContract: address(fixture.vault),
            stakingPositionContract: address(0x5106),
            approvedSwapRouter: address(fixture.router),
            venueCustodyA: VENUE_A,
            venueCustodyB: VENUE_B,
            collector: address(fixture.collector),
            feeScheduleId: UNWRAP_FEE_SCHEDULE,
            waiverEvidenceId: bytes32(0),
            evidenceHash: bytes32(uint256(0x5107)),
            holdAuthority: HOLD_AUTHORITY,
            sourceStateAuthority: SOURCE_STATE_AUTHORITY,
            safetyAuthority: SAFETY_AUTHORITY,
            issuedAt: 100,
            validFrom: 110,
            expiresAt: 200,
            schemaVersion: bytes32("1.0.0")
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(POLICY_SIGNER_KEY, fixture.policy.policyDigest(manifest));
        fixture.policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
    }

    function _realAuthorization(RealFixture memory fixture, uint256 amount)
        private
        pure
        returns (EconomicTypes.EntryAuthorization memory)
    {
        return EconomicTypes.EntryAuthorization({
            authorizationId: bytes32(uint256(0x5201)),
            wallet: WALLET,
            chainId: 46630,
            policyId: POLICY_ID,
            providerId: bytes32(uint256(0x5202)),
            action: EconomicTypes.EntryAction.Wrap,
            assetId: ASSET_ID,
            assetContract: address(fixture.source),
            targetContract: address(fixture.vault),
            maximumAmount: amount,
            nonce: 1,
            issuedAt: 100,
            validFrom: 110,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
    }

    function _realEntitlement(RealFixture memory fixture, uint256 amount)
        private
        view
        returns (EconomicTypes.ExitEntitlement memory entitlement)
    {
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit({
            action: EconomicTypes.ExitAction.Unwrap, assetContract: address(fixture.source), maximumAmount: amount
        });
        entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(0x5203)),
            wallet: WALLET,
            chainId: 46630,
            assetId: ASSET_ID,
            assetContract: address(fixture.source),
            positionContract: address(fixture.vault),
            actionLimits: limits,
            exitPolicyId: POLICY_ID,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
    }

    function _signAuthorization(
        RetailAuthorizationVerifier verifier,
        EconomicTypes.EntryAuthorization memory authorization
    ) private returns (bytes memory) {
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                EconomicTypes.domainSeparator(EconomicTypes.Environment.Testnet, address(verifier)),
                EconomicTypes.hashEntryAuthorization(authorization)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AUTHORIZATION_SIGNER_KEY, digest);
        return abi.encodePacked(r, s, v);
    }

    function _fundApproveAndWrap(
        RealFixture memory fixture,
        EconomicTypes.EntryAuthorization memory authorization,
        bytes memory signature,
        EconomicTypes.ExitEntitlement memory entitlement,
        uint256 amount
    ) private {
        fixture.source.mint(WALLET, amount);
        vm.prank(WALLET);
        fixture.source.approve(address(fixture.vault), amount);
        vm.prank(WALLET);
        fixture.vault.wrap(authorization, signature, amount, 5, entitlement);
    }

    function _recordRealExit(RealFixture memory fixture, uint256 amount)
        private
        returns (EconomicTypes.ExitEntitlement memory entitlement)
    {
        EconomicTypes.EntryAuthorization memory authorization = _realAuthorization(fixture, amount);
        entitlement = _realEntitlement(fixture, amount);
        _fundApproveAndWrap(
            fixture, authorization, _signAuthorization(fixture.verifier, authorization), entitlement, amount
        );
    }

    function _realExitRequest(RealFixture memory fixture, bytes32 entitlementId, uint256 amount)
        private
        pure
        returns (EconomicTypes.ExitRequest memory)
    {
        return EconomicTypes.ExitRequest({
            entitlementId: entitlementId,
            wallet: WALLET,
            destination: WALLET,
            positionContract: address(fixture.vault),
            assetContract: address(fixture.source),
            action: EconomicTypes.ExitAction.Unwrap,
            amount: amount,
            exitPolicyId: POLICY_ID,
            callingContract: address(fixture.vault)
        });
    }

    function _assertRealIncidentBlocked(EconomicTypes.ExitOutcome outcome) private {
        RealFixture memory fixture = _deployRealFixture();
        EconomicTypes.ExitEntitlement memory entitlement = _recordRealExit(fixture, 100);
        EconomicTypes.ExitRequest memory request = _realExitRequest(fixture, entitlement.entitlementId, 100);
        bytes32 decisionReference = bytes32(uint256(uint8(outcome)) + 0x5300);
        if (outcome == EconomicTypes.ExitOutcome.ExplicitHold) {
            vm.prank(HOLD_AUTHORITY);
            fixture.policy
                .setExplicitHold(
                    entitlement.entitlementId,
                    WALLET,
                    address(fixture.vault),
                    address(fixture.source),
                    decisionReference,
                    true
                );
        } else if (outcome == EconomicTypes.ExitOutcome.SourceRestriction) {
            vm.prank(SOURCE_STATE_AUTHORITY);
            fixture.policy
                .setSourceRestriction(address(fixture.vault), address(fixture.source), decisionReference, true);
        } else if (outcome == EconomicTypes.ExitOutcome.SourcePause) {
            vm.prank(SOURCE_STATE_AUTHORITY);
            fixture.policy.setSourcePause(address(fixture.vault), address(fixture.source), decisionReference, true);
        } else {
            vm.prank(SAFETY_AUTHORITY);
            fixture.policy.setUnsafeUnwind(address(fixture.vault), address(fixture.source), decisionReference, true);
        }

        vm.prank(WALLET);
        vm.expectRevert(abi.encodeWithSelector(RetailAuthorizationVerifier.ExitBlocked.selector, outcome));
        fixture.vault.unwrap(request, 3);

        require(
            fixture.verifier.remainingExitAmount(entitlement.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "entitlement consumed"
        );
        require(fixture.collector.callCount() == 1, "fee changed");
        require(fixture.source.balanceOf(address(fixture.vault)) == 100, "source changed");
        require(fixture.vault.wrappedAsset().balanceOf(WALLET) == 100, "wrapped changed");
        require(fixture.vault.wrappedAsset().totalSupply() == 100, "supply changed");
    }

    function _assertUnwrapTokenFailure(MockExactAsset source, bool returnFalse) private {
        vm.chainId(46630);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        vm.prank(WALLET);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));
        verifier.setExitDecision(
            EconomicTypes.ExitDecision({
                outcome: EconomicTypes.ExitOutcome.AllowWithCollector,
                collector: address(collector),
                feeScheduleId: UNWRAP_FEE_SCHEDULE,
                decisionReference: bytes32(uint256(0x5501))
            })
        );
        if (returnFalse) source.setReturnFalse(true);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidTokenResponse.selector);
        vault.unwrap(_exitRequest(vault, source, 100), 3);

        _assertMockUnwrapStateUnchanged(source, verifier, collector, vault);
    }

    function _assertWrapTokenFailure(MockExactAsset source, bool returnFalse) private {
        vm.chainId(46630);
        MockAuthorizationVerifier verifier = new MockAuthorizationVerifier();
        VaultDependency exitPolicy = new VaultDependency();
        MockFeeCollector collector = new MockFeeCollector();
        VaultDependency router = new VaultDependency();
        DinoWrapperVault vault = new DinoWrapperVault(
            _vaultConfigAddresses(source, address(verifier), address(exitPolicy), address(collector), address(router))
        );
        source.mint(WALLET, 100);
        vm.prank(WALLET);
        source.approve(address(vault), 100);
        if (returnFalse) source.setReturnFalse(true);

        vm.prank(WALLET);
        vm.expectRevert(DinoWrapperVault.InvalidTokenResponse.selector);
        vault.wrap(_wrapAuthorization(vault, source, 100), hex"1234", 100, 5, _unwrapEntitlement(vault, source, 100));

        require(verifier.callCount() == 0, "authorization retained");
        require(collector.callCount() == 0, "fee retained");
        require(source.balanceOf(WALLET) == 100, "wallet source changed");
        require(source.balanceOf(address(vault)) == 0, "vault source changed");
        require(vault.wrappedAsset().totalSupply() == 0, "supply changed");
    }

    function _assertMockUnwrapStateUnchanged(
        MockExactAsset source,
        MockAuthorizationVerifier verifier,
        MockFeeCollector collector,
        DinoWrapperVault vault
    ) private view {
        require(verifier.exitCallCount() == 0, "entitlement consumed");
        require(collector.callCount() == 1, "fee changed");
        require(source.balanceOf(address(vault)) == 100, "source changed");
        require(vault.wrappedAsset().balanceOf(WALLET) == 100, "wrapped changed");
        require(vault.wrappedAsset().totalSupply() == 100, "supply changed");
    }
}
