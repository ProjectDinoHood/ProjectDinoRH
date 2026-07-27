// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/EconomicExitPolicy.sol";

interface VmPolicy {
    function chainId(uint256 newChainId) external;

    function warp(uint256 newTimestamp) external;

    function addr(uint256 privateKey) external returns (address);

    function sign(uint256 privateKey, bytes32 digest) external returns (uint8 v, bytes32 r, bytes32 s);

    function prank(address caller) external;

    function expectRevert(bytes4 selector) external;

    function expectEmit(bool checkTopic1, bool checkTopic2, bool checkTopic3, bool checkData) external;
}

contract EconomicExitPolicyTest {
    VmPolicy private constant vm = VmPolicy(address(uint160(uint256(keccak256("hevm cheat code")))));

    address private constant SIGNER = address(0x1001);
    address private constant CONTROLLER = address(0x1002);
    uint256 private constant SIGNER_KEY = 0xA11CE;

    event IncidentStateChanged(
        bytes32 indexed stateKey,
        uint8 indexed stateType,
        bool previousActive,
        bytes32 previousDecisionReference,
        bool currentActive,
        bytes32 currentDecisionReference
    );

    function testBindsEnvironmentAndChain() external {
        vm.chainId(46630);
        EconomicExitPolicy policy = new EconomicExitPolicy(EconomicTypes.Environment.Testnet, SIGNER, CONTROLLER);

        require(policy.environment() == EconomicTypes.Environment.Testnet, "environment");
        require(policy.chainId() == 46630, "chain");
        require(policy.manifestSigner() == SIGNER, "signer");
        require(policy.policyController() == CONTROLLER, "controller");
    }

    function testActivatesExactSignedPolicy() external {
        vm.chainId(46630);
        vm.warp(120);
        address signer = vm.addr(SIGNER_KEY);
        EconomicExitPolicy policy = new EconomicExitPolicy(EconomicTypes.Environment.Testnet, signer, CONTROLLER);
        EconomicExitPolicy.PolicyManifest memory manifest = _manifest(address(policy));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, policy.policyDigest(manifest));

        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));

        require(policy.currentPolicyId() == manifest.policyId, "policy id");
        require(policy.currentPolicyEpoch() == 1, "epoch");
        require(policy.currentPolicyDigest() == policy.policyDigest(manifest), "digest");
    }

    function testReturnsExactCollectorDecision() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        EconomicTypes.ExitRequest memory request = _request(manifest);

        EconomicTypes.ExitDecision memory decision = policy.evaluateExit(request);

        require(decision.outcome == EconomicTypes.ExitOutcome.AllowWithCollector, "outcome");
        require(decision.collector == manifest.collector, "collector");
        require(decision.feeScheduleId == manifest.feeScheduleId, "schedule");
        require(decision.decisionReference == policy.currentPolicyDigest(), "reference");
    }

    function testRejectsWrongPolicySigner() external {
        vm.chainId(46630);
        vm.warp(120);
        EconomicExitPolicy policy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(SIGNER_KEY), CONTROLLER);
        EconomicExitPolicy.PolicyManifest memory manifest = _manifest(address(policy));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY + 1, policy.policyDigest(manifest));

        vm.expectRevert(EconomicExitPolicy.InvalidPolicySignature.selector);
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
    }

    function testRejectsMalformedAndMalleablePolicySignatures() external {
        vm.chainId(46630);
        vm.warp(120);
        EconomicExitPolicy policy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(SIGNER_KEY), CONTROLLER);
        EconomicExitPolicy.PolicyManifest memory manifest = _manifest(address(policy));
        bytes32 digest = policy.policyDigest(manifest);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, digest);

        vm.expectRevert(EconomicExitPolicy.InvalidPolicySignature.selector);
        policy.activatePolicy(manifest, new bytes(64));
        bytes32 highS = bytes32(
            0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141 - uint256(s)
        );
        vm.expectRevert(EconomicExitPolicy.InvalidPolicySignature.selector);
        policy.activatePolicy(manifest, abi.encodePacked(r, highS, uint8(v == 27 ? 28 : 27)));
    }

    function testRejectsMalformedPolicyBindingsAndFeeMode() external {
        vm.chainId(46630);
        vm.warp(120);
        EconomicExitPolicy policy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(SIGNER_KEY), CONTROLLER);
        EconomicExitPolicy.PolicyManifest memory manifest = _manifest(address(policy));

        manifest.chainId = 4663;
        _expectInvalidPolicy(policy, manifest);
        manifest.chainId = 46630;
        manifest.policyContract = address(0x9999);
        _expectInvalidPolicy(policy, manifest);
        manifest.policyContract = address(policy);
        manifest.schemaVersion = bytes32("2.0.0");
        _expectInvalidPolicy(policy, manifest);
        manifest.schemaVersion = bytes32("1.0.0");
        manifest.waiverEvidenceId = bytes32(uint256(4));
        _expectInvalidPolicy(policy, manifest);
        manifest.waiverEvidenceId = bytes32(0);
        manifest.venueCustodyB = manifest.venueCustodyA;
        _expectInvalidPolicy(policy, manifest);
    }

    function testRejectsPrematurePolicyAndNonIncreasingEpoch() external {
        vm.chainId(46630);
        vm.warp(109);
        EconomicExitPolicy policy =
            new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(SIGNER_KEY), CONTROLLER);
        EconomicExitPolicy.PolicyManifest memory manifest = _manifest(address(policy));
        _expectInvalidPolicy(policy, manifest);

        vm.warp(120);
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, policy.policyDigest(manifest));
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
        vm.expectRevert(EconomicExitPolicy.InvalidPolicy.selector);
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));

        manifest.policyEpoch = 2;
        manifest.policyId = bytes32(uint256(99));
        (v, r, s) = vm.sign(SIGNER_KEY, policy.policyDigest(manifest));
        vm.expectRevert(EconomicExitPolicy.InvalidPolicy.selector);
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
    }

    function testAppliesSafetyFirstBlockingPrecedence() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        EconomicTypes.ExitRequest memory request = _request(manifest);

        vm.prank(manifest.holdAuthority);
        policy.setExplicitHold(
            request.entitlementId,
            request.wallet,
            request.positionContract,
            request.assetContract,
            bytes32(uint256(11)),
            true
        );
        vm.prank(manifest.sourceStateAuthority);
        policy.setSourceRestriction(request.positionContract, request.assetContract, bytes32(uint256(12)), true);
        vm.prank(manifest.sourceStateAuthority);
        policy.setSourcePause(request.positionContract, request.assetContract, bytes32(uint256(13)), true);
        vm.prank(manifest.safetyAuthority);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(14)), true);

        EconomicTypes.ExitDecision memory decision = policy.evaluateExit(request);
        require(decision.outcome == EconomicTypes.ExitOutcome.UnsafeUnwind, "unsafe precedence");
        require(decision.decisionReference == bytes32(uint256(14)), "unsafe reference");
    }

    function testEmitsPreviousAndCurrentIncidentState() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        EconomicTypes.ExitRequest memory request = _request(manifest);
        bytes32 stateKey = keccak256(abi.encode(request.positionContract, request.assetContract));

        vm.expectEmit(true, true, false, true);
        emit IncidentStateChanged(stateKey, 4, false, bytes32(0), true, bytes32(uint256(14)));
        vm.prank(manifest.safetyAuthority);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(14)), true);

        vm.expectEmit(true, true, false, true);
        emit IncidentStateChanged(stateKey, 4, true, bytes32(uint256(14)), false, bytes32(0));
        vm.prank(manifest.safetyAuthority);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(0), false);
    }

    function testRejectsUnauthorizedAndIdempotentIncidentTransitions() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        EconomicTypes.ExitRequest memory request = _request(manifest);

        vm.expectRevert(EconomicExitPolicy.UnauthorizedRole.selector);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(14)), true);

        vm.prank(manifest.safetyAuthority);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(14)), true);
        vm.prank(manifest.safetyAuthority);
        vm.expectRevert(EconomicExitPolicy.InvalidTransition.selector);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(15)), true);
    }

    function testRevealsEachBlockingPrecedenceAsHigherStatesClear() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        EconomicTypes.ExitRequest memory request = _request(manifest);
        vm.prank(manifest.holdAuthority);
        policy.setExplicitHold(
            request.entitlementId,
            request.wallet,
            request.positionContract,
            request.assetContract,
            bytes32(uint256(11)),
            true
        );
        vm.prank(manifest.sourceStateAuthority);
        policy.setSourceRestriction(request.positionContract, request.assetContract, bytes32(uint256(12)), true);
        vm.prank(manifest.sourceStateAuthority);
        policy.setSourcePause(request.positionContract, request.assetContract, bytes32(uint256(13)), true);
        vm.prank(manifest.safetyAuthority);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(uint256(14)), true);

        vm.prank(manifest.safetyAuthority);
        policy.setUnsafeUnwind(request.positionContract, request.assetContract, bytes32(0), false);
        require(policy.evaluateExit(request).outcome == EconomicTypes.ExitOutcome.SourcePause, "pause");
        vm.prank(manifest.sourceStateAuthority);
        policy.setSourcePause(request.positionContract, request.assetContract, bytes32(0), false);
        require(policy.evaluateExit(request).outcome == EconomicTypes.ExitOutcome.SourceRestriction, "restriction");
        vm.prank(manifest.sourceStateAuthority);
        policy.setSourceRestriction(request.positionContract, request.assetContract, bytes32(0), false);
        require(policy.evaluateExit(request).outcome == EconomicTypes.ExitOutcome.ExplicitHold, "hold");
        vm.prank(manifest.holdAuthority);
        policy.setExplicitHold(
            request.entitlementId,
            request.wallet,
            request.positionContract,
            request.assetContract,
            bytes32(0),
            false
        );
        require(policy.evaluateExit(request).outcome == EconomicTypes.ExitOutcome.AllowWithCollector, "allow");
    }

    function testReturnsExactApprovedWaiverAtHigherEpoch() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        manifest.policyEpoch = 2;
        manifest.collector = address(0);
        manifest.feeScheduleId = bytes32(0);
        manifest.waiverEvidenceId = bytes32(uint256(77));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, policy.policyDigest(manifest));
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));

        EconomicTypes.ExitDecision memory decision = policy.evaluateExit(_request(manifest));

        require(decision.outcome == EconomicTypes.ExitOutcome.AllowWithWaiver, "outcome");
        require(decision.collector == address(0), "collector");
        require(decision.feeScheduleId == bytes32(0), "schedule");
        require(decision.decisionReference == manifest.waiverEvidenceId, "waiver");
    }

    function testRejectsExitAfterPolicyExpiry() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        vm.warp(manifest.expiresAt);

        vm.expectRevert(EconomicExitPolicy.PolicyUnavailable.selector);
        policy.evaluateExit(_request(manifest));
    }

    function testRejectsExitAfterExactPolicyRevocation() external {
        (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest) = _activatedPolicy();
        vm.prank(CONTROLLER);
        policy.revokePolicy(manifest.policyId, manifest.policyEpoch);

        vm.expectRevert(EconomicExitPolicy.PolicyUnavailable.selector);
        policy.evaluateExit(_request(manifest));
    }

    function _activatedPolicy()
        private
        returns (EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest)
    {
        vm.chainId(46630);
        vm.warp(120);
        policy = new EconomicExitPolicy(EconomicTypes.Environment.Testnet, vm.addr(SIGNER_KEY), CONTROLLER);
        manifest = _manifest(address(policy));
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, policy.policyDigest(manifest));
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
    }

    function _expectInvalidPolicy(EconomicExitPolicy policy, EconomicExitPolicy.PolicyManifest memory manifest)
        private
    {
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(SIGNER_KEY, policy.policyDigest(manifest));
        vm.expectRevert(EconomicExitPolicy.InvalidPolicy.selector);
        policy.activatePolicy(manifest, abi.encodePacked(r, s, v));
    }

    function _request(EconomicExitPolicy.PolicyManifest memory manifest)
        private
        pure
        returns (EconomicTypes.ExitRequest memory)
    {
        return EconomicTypes.ExitRequest({
            entitlementId: bytes32(uint256(20)),
            wallet: address(0x3001),
            destination: address(0x3001),
            positionContract: manifest.wrapperPositionContract,
            assetContract: address(0x3002),
            action: EconomicTypes.ExitAction.Unwrap,
            amount: 10,
            exitPolicyId: manifest.policyId,
            callingContract: manifest.wrapperPositionContract
        });
    }

    function _manifest(address policyContract)
        private
        pure
        returns (EconomicExitPolicy.PolicyManifest memory manifest)
    {
        manifest = EconomicExitPolicy.PolicyManifest({
            policyId: bytes32(uint256(1)),
            policyEpoch: 1,
            chainId: 46630,
            policyContract: policyContract,
            wrapperPositionContract: address(0x2001),
            stakingPositionContract: address(0x2002),
            approvedSwapRouter: address(0x2003),
            venueCustodyA: address(0x2004),
            venueCustodyB: address(0x2005),
            collector: address(0x2006),
            feeScheduleId: bytes32(uint256(2)),
            waiverEvidenceId: bytes32(0),
            evidenceHash: bytes32(uint256(3)),
            holdAuthority: address(0x2007),
            sourceStateAuthority: address(0x2008),
            safetyAuthority: address(0x2009),
            issuedAt: 100,
            validFrom: 110,
            expiresAt: 200,
            schemaVersion: bytes32("1.0.0")
        });
    }
}
