// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/RetailAuthorizationVerifier.sol";

interface VmVerifier {
    function chainId(uint256 newChainId) external;

    function warp(uint256 newTimestamp) external;

    function addr(uint256 privateKey) external returns (address);

    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);

    function prank(address caller) external;

    function expectRevert(bytes4 selector) external;

    function expectRevert(bytes calldata revertData) external;
}

contract ReassignmentRouterHarness {
    error ForcedReassignmentRevert();

    function execute(
        RetailAuthorizationVerifier verifier,
        EconomicTypes.EntryAuthorization calldata authorization,
        bytes calldata signature,
        uint256 requestedAmount,
        EconomicTypes.EntitlementReassignment calldata reassignment
    ) external returns (bytes32) {
        verifier.consumeEntryAuthorization(authorization, signature, requestedAmount);
        return verifier.reassignExitEntitlement(authorization.authorizationId, reassignment);
    }

    function executeAndRevert(
        RetailAuthorizationVerifier verifier,
        EconomicTypes.EntryAuthorization calldata authorization,
        bytes calldata signature,
        EconomicTypes.EntitlementReassignment calldata reassignment
    ) external {
        verifier.consumeEntryAuthorization(authorization, signature, reassignment.amount);
        verifier.reassignExitEntitlement(authorization.authorizationId, reassignment);
        revert ForcedReassignmentRevert();
    }
}

contract RetailAuthorizationVerifierTest {
    VmVerifier private constant vm = VmVerifier(address(uint160(uint256(keccak256("hevm cheat code")))));
    uint256 private constant AUTHORIZATION_SIGNER_KEY = 0xB0B;
    uint256 private constant POLICY_SIGNER_KEY = 0xC0C;
    uint256 private constant SECP256K1_ORDER = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141;
    error ForcedRevert();

    function testBindsEnvironmentAndPolicy() external {
        vm.chainId(46630);
        EconomicExitPolicy policy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, address(0x1001), address(0x1002));
        RetailAuthorizationVerifier verifier = new RetailAuthorizationVerifier(
            EconomicTypes.Environment.Testnet, address(0x1003), address(0x1004), policy
        );

        require(verifier.environment() == EconomicTypes.Environment.Testnet, "environment");
        require(verifier.chainId() == 46630, "chain");
        require(verifier.currentAuthorizationSigner() == address(0x1003), "signer");
        require(verifier.authorizationController() == address(0x1004), "controller");
        require(address(verifier.exitPolicy()) == address(policy), "policy");
    }

    function testConsumesExactSignedEntryAuthorizationOnce() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        bytes memory signature = _signAuthorization(verifier, authorization);

        bytes32 authorizationId = verifier.consumeEntryAuthorization(authorization, signature, 100);

        require(authorizationId == authorization.authorizationId, "authorization id");
        vm.expectRevert(RetailAuthorizationVerifier.AuthorizationReplay.selector);
        verifier.consumeEntryAuthorization(authorization, signature, 100);
    }

    function testRejectsMalleableEntrySignatureWithoutStateChange() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                EconomicTypes.domainSeparator(EconomicTypes.Environment.Testnet, address(verifier)),
                EconomicTypes.hashEntryAuthorization(authorization)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AUTHORIZATION_SIGNER_KEY, digest);
        bytes32 highS = bytes32(SECP256K1_ORDER - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;

        vm.expectRevert(RetailAuthorizationVerifier.InvalidSignature.selector);
        verifier.consumeEntryAuthorization(authorization, abi.encodePacked(r, highS, flippedV), 100);
        require(
            verifier.remainingExitAmount(bytes32(uint256(200)), EconomicTypes.ExitAction.Unwrap) == 0, "state changed"
        );
    }

    function testRejectsMalformedAndWrongSignerEntrySignatures() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));

        vm.expectRevert(RetailAuthorizationVerifier.InvalidSignature.selector);
        verifier.consumeEntryAuthorization(authorization, new bytes(64), 100);

        bytes32 digest = keccak256(
            abi.encodePacked(
                "\x19\x01",
                EconomicTypes.domainSeparator(EconomicTypes.Environment.Testnet, address(verifier)),
                EconomicTypes.hashEntryAuthorization(authorization)
            )
        );
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(AUTHORIZATION_SIGNER_KEY, digest);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidSignature.selector);
        verifier.consumeEntryAuthorization(authorization, abi.encodePacked(r, s, uint8(v == 27 ? 0 : 1)), 100);

        (v, r, s) = vm.sign(AUTHORIZATION_SIGNER_KEY + 1, digest);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidSignature.selector);
        verifier.consumeEntryAuthorization(authorization, abi.encodePacked(r, s, v), 100);

        vm.expectRevert(RetailAuthorizationVerifier.InvalidSignature.selector);
        verifier.consumeEntryAuthorization(authorization, new bytes(65), 100);
    }

    function testRejectsSignatureFromAnotherVerifierDomain() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        (RetailAuthorizationVerifier other,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));

        vm.expectRevert(RetailAuthorizationVerifier.InvalidSignature.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(other, authorization), 100);
    }

    function testRejectsUnauthorizedAuthorizationControls() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();

        vm.expectRevert(RetailAuthorizationVerifier.UnauthorizedRole.selector);
        verifier.setAuthorizationSigner(address(0x7771));
        vm.expectRevert(RetailAuthorizationVerifier.UnauthorizedRole.selector);
        verifier.revokeEntryAuthorization(bytes32(uint256(7772)));
        vm.expectRevert(RetailAuthorizationVerifier.UnauthorizedRole.selector);
        verifier.advanceMinimumNonce(address(this), EconomicTypes.EntryAction.Wrap, 2);
    }

    function testRejectsEntryTimeAmountSchemaAndCallerMismatches() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));

        authorization.validFrom = 121;
        vm.expectRevert(RetailAuthorizationVerifier.InvalidAuthorization.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);

        authorization.validFrom = 110;
        authorization.expiresAt = 120;
        vm.expectRevert(RetailAuthorizationVerifier.InvalidAuthorization.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);

        authorization.expiresAt = 200;
        vm.expectRevert(RetailAuthorizationVerifier.InvalidAuthorization.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 0);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidAuthorization.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 101);

        authorization.schemaVersion = bytes32("2.0.0");
        vm.expectRevert(RetailAuthorizationVerifier.InvalidAuthorization.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);

        authorization.schemaVersion = bytes32("1.0.0");
        authorization.targetContract = address(0x4011);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidAuthorization.selector);
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);
    }

    function testRejectsReusedWalletActionNonceUnderAnotherAuthorizationId() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory first =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        verifier.consumeEntryAuthorization(first, _signAuthorization(verifier, first), 100);
        EconomicTypes.EntryAuthorization memory second = first;
        second.authorizationId = bytes32(uint256(104));

        vm.expectRevert(RetailAuthorizationVerifier.AuthorizationReplay.selector);
        verifier.consumeEntryAuthorization(second, _signAuthorization(verifier, second), 100);
    }

    function testRejectsRevokedEntryAuthorization() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        bytes memory signature = _signAuthorization(verifier, authorization);
        vm.prank(address(0x1004));
        verifier.revokeEntryAuthorization(authorization.authorizationId);

        vm.expectRevert(RetailAuthorizationVerifier.AuthorizationRevoked.selector);
        verifier.consumeEntryAuthorization(authorization, signature, 100);
    }

    function testRejectsNonceSupersededForExactWalletAndAction() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        bytes memory signature = _signAuthorization(verifier, authorization);
        vm.prank(address(0x1004));
        verifier.advanceMinimumNonce(address(this), EconomicTypes.EntryAction.Wrap, 2);

        vm.expectRevert(RetailAuthorizationVerifier.NonceSuperseded.selector);
        verifier.consumeEntryAuthorization(authorization, signature, 100);
    }

    function testRejectsStateChangeOnCounterfactualChain() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        vm.chainId(4663);

        vm.expectRevert(
            abi.encodeWithSelector(EconomicTypes.WrongEnvironmentChain.selector, uint256(46630), uint256(4663))
        );
        verifier.consumeEntryAuthorization(
            _authorization(EconomicTypes.EntryAction.Wrap, address(this)), new bytes(65), 100
        );
    }

    function testRecordsAndConsumesSameWalletExitEntitlement() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit({
            action: EconomicTypes.ExitAction.Unwrap, assetContract: authorization.assetContract, maximumAmount: 100
        });
        EconomicTypes.ExitEntitlement memory entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(200)),
            wallet: address(this),
            chainId: 46630,
            assetId: authorization.assetId,
            assetContract: authorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: authorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
        verifier.recordExitEntitlement(authorization.authorizationId, entitlement);

        EconomicTypes.ExitRequest memory request = EconomicTypes.ExitRequest({
            entitlementId: entitlement.entitlementId,
            wallet: address(this),
            destination: address(this),
            positionContract: address(this),
            assetContract: authorization.assetContract,
            action: EconomicTypes.ExitAction.Unwrap,
            amount: 40,
            exitPolicyId: authorization.policyId,
            callingContract: address(this)
        });
        EconomicTypes.ExitDecision memory decision = verifier.consumeExitEntitlement(request);

        require(decision.outcome == EconomicTypes.ExitOutcome.AllowWithCollector, "outcome");
        require(
            verifier.remainingExitAmount(entitlement.entitlementId, EconomicTypes.ExitAction.Unwrap) == 60, "remaining"
        );
    }

    function testRejectsInflatedExitEntitlement() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unwrap, authorization.assetContract, 101);
        EconomicTypes.ExitEntitlement memory entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(200)),
            wallet: address(this),
            chainId: 46630,
            assetId: authorization.assetId,
            assetContract: authorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: authorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });

        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.recordExitEntitlement(authorization.authorizationId, entitlement);
    }

    function testRejectsNoncanonicalStakeEntitlementAndWrongRecorder() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Stake, address(this));
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](2);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Claim, address(0x4010), 25);
        limits[1] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unstake, authorization.assetContract, 100);
        EconomicTypes.ExitEntitlement memory entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(201)),
            wallet: address(this),
            chainId: 46630,
            assetId: authorization.assetId,
            assetContract: authorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: authorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });

        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.recordExitEntitlement(authorization.authorizationId, entitlement);

        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unstake, authorization.assetContract, 100);
        limits[1] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Claim, address(0x4010), 25);
        vm.prank(address(0x4012));
        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.recordExitEntitlement(authorization.authorizationId, entitlement);
    }

    function testRejectsWrongWalletDestinationAndOverAmountWithoutConsumption() external {
        (RetailAuthorizationVerifier verifier,, EconomicTypes.ExitRequest memory request) = _recordedExit();

        request.destination = address(0x6002);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.consumeExitEntitlement(request);

        request.destination = request.wallet;
        request.amount = 101;
        vm.expectRevert(EconomicTypes.ExhaustedEntitlement.selector);
        verifier.consumeExitEntitlement(request);

        require(
            verifier.remainingExitAmount(request.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "invalid exit consumed"
        );
    }

    function testRejectsExitBindingAndExpiryMismatchesWithoutConsumption() external {
        (RetailAuthorizationVerifier verifier,, EconomicTypes.ExitRequest memory request) = _recordedExit();

        request.wallet = address(0x6002);
        request.destination = address(0x6002);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.consumeExitEntitlement(request);

        request.wallet = address(this);
        request.destination = address(this);
        request.assetContract = address(0x6003);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.consumeExitEntitlement(request);

        request.assetContract = address(0x4001);
        request.callingContract = address(0x6004);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.consumeExitEntitlement(request);

        require(
            verifier.remainingExitAmount(request.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "binding failure consumed"
        );
        vm.warp(180);
        request.callingContract = address(this);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidEntitlement.selector);
        verifier.consumeExitEntitlement(request);
    }

    function testReassignsOnlyThroughApprovedRouterAndDistinctCustody() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory wrapAuthorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        verifier.consumeEntryAuthorization(wrapAuthorization, _signAuthorization(verifier, wrapAuthorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unwrap, wrapAuthorization.assetContract, 100);
        EconomicTypes.ExitEntitlement memory source = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(200)),
            wallet: address(this),
            chainId: 46630,
            assetId: wrapAuthorization.assetId,
            assetContract: wrapAuthorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: wrapAuthorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
        verifier.recordExitEntitlement(wrapAuthorization.authorizationId, source);

        EconomicTypes.EntryAuthorization memory swapAuthorization =
            _authorization(EconomicTypes.EntryAction.Swap, address(0x5003));
        swapAuthorization.authorizationId = bytes32(uint256(300));
        swapAuthorization.nonce = 2;
        swapAuthorization.maximumAmount = 40;
        bytes memory swapSignature = _signAuthorization(verifier, swapAuthorization);
        vm.prank(address(0x5003));
        verifier.consumeEntryAuthorization(swapAuthorization, swapSignature, 40);
        EconomicTypes.EntitlementReassignment memory reassignment = EconomicTypes.EntitlementReassignment({
            entryAuthorizationId: swapAuthorization.authorizationId,
            sourceEntitlementId: source.entitlementId,
            sourceWallet: address(this),
            destinationWallet: address(0x6001),
            positionContract: address(this),
            assetContract: wrapAuthorization.assetContract,
            amount: 40,
            exitPolicyId: wrapAuthorization.policyId,
            venueCustody: address(0x5004),
            callingRouter: address(0x5003)
        });
        vm.prank(address(0x5003));
        bytes32 destinationId = verifier.reassignExitEntitlement(swapAuthorization.authorizationId, reassignment);

        require(
            verifier.remainingExitAmount(source.entitlementId, EconomicTypes.ExitAction.Unwrap) == 60,
            "source remaining"
        );
        require(
            verifier.remainingExitAmount(destinationId, EconomicTypes.ExitAction.Unwrap) == 40, "destination remaining"
        );
        vm.prank(address(0x5003));
        vm.expectRevert(RetailAuthorizationVerifier.InvalidReassignment.selector);
        verifier.reassignExitEntitlement(swapAuthorization.authorizationId, reassignment);
        require(
            verifier.remainingExitAmount(source.entitlementId, EconomicTypes.ExitAction.Unwrap) == 60,
            "replay changed source"
        );
    }

    function testDestinationAuthorizedReassignmentRejectsBindingsAndRollsBackAtomically() external {
        ReassignmentRouterHarness router = new ReassignmentRouterHarness();
        (RetailAuthorizationVerifier verifier,) = _verifierForRouter(address(router));
        EconomicTypes.EntryAuthorization memory wrapAuthorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        verifier.consumeEntryAuthorization(wrapAuthorization, _signAuthorization(verifier, wrapAuthorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unwrap, wrapAuthorization.assetContract, 100);
        EconomicTypes.ExitEntitlement memory source = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(200)),
            wallet: address(this),
            chainId: 46630,
            assetId: wrapAuthorization.assetId,
            assetContract: wrapAuthorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: wrapAuthorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
        verifier.recordExitEntitlement(wrapAuthorization.authorizationId, source);

        EconomicTypes.EntryAuthorization memory swapAuthorization =
            _authorization(EconomicTypes.EntryAction.Swap, address(router));
        swapAuthorization.authorizationId = bytes32(uint256(300));
        swapAuthorization.wallet = address(0x6001);
        swapAuthorization.nonce = 2;
        swapAuthorization.maximumAmount = 40;
        bytes memory signature = _signAuthorization(verifier, swapAuthorization);
        EconomicTypes.EntitlementReassignment memory reassignment = EconomicTypes.EntitlementReassignment({
            entryAuthorizationId: swapAuthorization.authorizationId,
            sourceEntitlementId: source.entitlementId,
            sourceWallet: address(this),
            destinationWallet: swapAuthorization.wallet,
            positionContract: address(this),
            assetContract: wrapAuthorization.assetContract,
            amount: 40,
            exitPolicyId: wrapAuthorization.policyId,
            venueCustody: address(0x5004),
            callingRouter: address(router)
        });

        EconomicTypes.EntitlementReassignment memory invalid = reassignment;
        invalid.venueCustody = address(0x6010);
        vm.expectRevert(RetailAuthorizationVerifier.InvalidReassignment.selector);
        router.execute(verifier, swapAuthorization, signature, 40, invalid);
        reassignment.venueCustody = address(0x5004);
        reassignment.amount = 39;
        vm.expectRevert(RetailAuthorizationVerifier.InvalidReassignment.selector);
        router.execute(verifier, swapAuthorization, signature, 40, reassignment);
        reassignment.amount = 40;

        try router.executeAndRevert(verifier, swapAuthorization, signature, reassignment) {
            revert("expected revert");
        } catch {}
        bytes32 destinationId = EconomicTypes.hashEntitlementReassignment(reassignment);
        require(
            verifier.remainingExitAmount(source.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "rollback changed source"
        );
        require(
            verifier.remainingExitAmount(destinationId, EconomicTypes.ExitAction.Unwrap) == 0,
            "rollback kept destination"
        );

        router.execute(verifier, swapAuthorization, signature, 40, reassignment);
        require(
            verifier.remainingExitAmount(source.entitlementId, EconomicTypes.ExitAction.Unwrap) == 60,
            "source conservation"
        );
        require(
            verifier.remainingExitAmount(destinationId, EconomicTypes.ExitAction.Unwrap) == 40,
            "destination conservation"
        );
    }

    function testRestoresExitConsumptionWhenOuterTransactionReverts() external {
        (RetailAuthorizationVerifier verifier,, EconomicTypes.ExitRequest memory request) = _recordedExit();

        try this.consumeAndRevert(verifier, request) {
            revert("expected revert");
        } catch {}

        require(
            verifier.remainingExitAmount(request.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "consumption not restored"
        );
    }

    function testKeepsRecordedExitAfterEntrySignerRevocation() external {
        (RetailAuthorizationVerifier verifier,, EconomicTypes.ExitRequest memory request) = _recordedExit();
        vm.prank(address(0x1004));
        verifier.setAuthorizationSigner(address(0));

        verifier.consumeExitEntitlement(request);

        require(
            verifier.remainingExitAmount(request.entitlementId, EconomicTypes.ExitAction.Unwrap) == 60,
            "exit unavailable"
        );
    }

    function testConsumesStakeClaimAgainstItsExactClaimAsset() external {
        (RetailAuthorizationVerifier verifier,) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Stake, address(this));
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](2);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unstake, authorization.assetContract, 100);
        limits[1] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Claim, address(0x4010), 25);
        EconomicTypes.ExitEntitlement memory entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(201)),
            wallet: address(this),
            chainId: 46630,
            assetId: authorization.assetId,
            assetContract: authorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: authorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
        verifier.recordExitEntitlement(authorization.authorizationId, entitlement);
        EconomicTypes.ExitRequest memory request = EconomicTypes.ExitRequest({
            entitlementId: entitlement.entitlementId,
            wallet: address(this),
            destination: address(this),
            positionContract: address(this),
            assetContract: address(0x4010),
            action: EconomicTypes.ExitAction.Claim,
            amount: 10,
            exitPolicyId: authorization.policyId,
            callingContract: address(this)
        });

        verifier.consumeExitEntitlement(request);

        require(
            verifier.remainingExitAmount(entitlement.entitlementId, EconomicTypes.ExitAction.Claim) == 15,
            "claim remaining"
        );
    }

    function testBlocksExitWithoutConsumingWhenPolicyReportsUnsafe() external {
        (RetailAuthorizationVerifier verifier, EconomicExitPolicy policy, EconomicTypes.ExitRequest memory request) =
            _recordedExit();
        vm.prank(address(0x5009));
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(900)), true);

        vm.expectRevert(
            abi.encodeWithSelector(
                RetailAuthorizationVerifier.ExitBlocked.selector, EconomicTypes.ExitOutcome.UnsafeUnwind
            )
        );
        verifier.consumeExitEntitlement(request);
        require(
            verifier.remainingExitAmount(request.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "blocked exit consumed"
        );
    }

    function testAllPolicyBlocksPreserveExitEntitlement() external {
        _assertBlockedWithoutConsumption(EconomicTypes.ExitOutcome.ExplicitHold);
        _assertBlockedWithoutConsumption(EconomicTypes.ExitOutcome.SourceRestriction);
        _assertBlockedWithoutConsumption(EconomicTypes.ExitOutcome.SourcePause);
        _assertBlockedWithoutConsumption(EconomicTypes.ExitOutcome.UnsafeUnwind);
    }

    function consumeAndRevert(RetailAuthorizationVerifier verifier, EconomicTypes.ExitRequest calldata request)
        external
    {
        verifier.consumeExitEntitlement(request);
        revert ForcedRevert();
    }

    function _verifier() private returns (RetailAuthorizationVerifier verifier, EconomicExitPolicy policy) {
        return _verifierForRouter(address(0x5003));
    }

    function _verifierForRouter(address router)
        private
        returns (RetailAuthorizationVerifier verifier, EconomicExitPolicy policy)
    {
        vm.chainId(46630);
        vm.warp(120);
        policy = new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(POLICY_SIGNER_KEY), address(0x1002));
        verifier = new RetailAuthorizationVerifier(
            EconomicTypes.Environment.Testnet, vm.addr(AUTHORIZATION_SIGNER_KEY), address(0x1004), policy
        );
        _activatePolicy(policy, router);
    }

    function _assertBlockedWithoutConsumption(EconomicTypes.ExitOutcome outcome) private {
        (RetailAuthorizationVerifier verifier, EconomicExitPolicy policy, EconomicTypes.ExitRequest memory request) =
            _recordedExit();
        if (outcome == EconomicTypes.ExitOutcome.ExplicitHold) {
            vm.prank(address(0x5007));
            policy.setExplicitHold(
                request.entitlementId,
                request.wallet,
                request.positionContract,
                request.assetContract,
                bytes32(uint256(901)),
                true
            );
        } else if (outcome == EconomicTypes.ExitOutcome.SourceRestriction) {
            vm.prank(address(0x5008));
            policy.setSourceRestriction(
                request.positionContract, request.assetContract, bytes32(uint256(902)), true
            );
        } else if (outcome == EconomicTypes.ExitOutcome.SourcePause) {
            vm.prank(address(0x5008));
            policy.setSourcePause(request.positionContract, request.assetContract, bytes32(uint256(903)), true);
        } else {
            vm.prank(address(0x5009));
            policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(904)), true);
        }
        vm.expectRevert(abi.encodeWithSelector(RetailAuthorizationVerifier.ExitBlocked.selector, outcome));
        verifier.consumeExitEntitlement(request);
        require(
            verifier.remainingExitAmount(request.entitlementId, EconomicTypes.ExitAction.Unwrap) == 100,
            "blocked exit consumed"
        );
    }

    function _authorization(EconomicTypes.EntryAction action, address target)
        private
        view
        returns (EconomicTypes.EntryAuthorization memory)
    {
        return EconomicTypes.EntryAuthorization({
            authorizationId: bytes32(uint256(100)),
            wallet: address(this),
            chainId: 46630,
            policyId: bytes32(uint256(101)),
            providerId: bytes32(uint256(102)),
            action: action,
            assetId: bytes32(uint256(103)),
            assetContract: address(0x4001),
            targetContract: target,
            maximumAmount: 100,
            nonce: 1,
            issuedAt: 100,
            validFrom: 110,
            expiresAt: 200,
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

    function _activatePolicy(EconomicExitPolicy policy, address router) private {
        EconomicExitPolicy.PolicyManifest memory manifest = EconomicExitPolicy.PolicyManifest({
            policyId: bytes32(uint256(101)),
            policyEpoch: 1,
            chainId: 46630,
            policyContract: address(policy),
            wrapperPositionContract: address(this),
            stakingPositionContract: address(0x5002),
            approvedSwapRouter: router,
            venueCustodyA: address(0x5004),
            venueCustodyB: address(0x5005),
            collector: address(0x5006),
            feeScheduleId: bytes32(uint256(501)),
            waiverEvidenceId: bytes32(0),
            evidenceHash: bytes32(uint256(502)),
            holdAuthority: address(0x5007),
            sourceStateAuthority: address(0x5008),
            safetyAuthority: address(0x5009),
            issuedAt: 100,
            validFrom: 110,
            expiresAt: 200,
            schemaVersion: bytes32("1.0.0")
        });
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(POLICY_SIGNER_KEY, policy.policyDigest(manifest));
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
    }

    function _recordedExit()
        private
        returns (
            RetailAuthorizationVerifier verifier,
            EconomicExitPolicy policy,
            EconomicTypes.ExitRequest memory request
        )
    {
        (verifier, policy) = _verifier();
        EconomicTypes.EntryAuthorization memory authorization =
            _authorization(EconomicTypes.EntryAction.Wrap, address(this));
        verifier.consumeEntryAuthorization(authorization, _signAuthorization(verifier, authorization), 100);
        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](1);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unwrap, authorization.assetContract, 100);
        EconomicTypes.ExitEntitlement memory entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(200)),
            wallet: address(this),
            chainId: 46630,
            assetId: authorization.assetId,
            assetContract: authorization.assetContract,
            positionContract: address(this),
            actionLimits: limits,
            exitPolicyId: authorization.policyId,
            recordedAt: block.timestamp,
            expiresAt: 180,
            schemaVersion: bytes32("1.0.0")
        });
        verifier.recordExitEntitlement(authorization.authorizationId, entitlement);
        request = EconomicTypes.ExitRequest({
            entitlementId: entitlement.entitlementId,
            wallet: address(this),
            destination: address(this),
            positionContract: address(this),
            assetContract: authorization.assetContract,
            action: EconomicTypes.ExitAction.Unwrap,
            amount: 40,
            exitPolicyId: authorization.policyId,
            callingContract: address(this)
        });
    }
}
