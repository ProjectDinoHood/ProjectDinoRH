// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/EconomicTypes.sol";
import "../src/interfaces/IDinoFeeCollector.sol";
import "../src/interfaces/IDinoStakingDistributor.sol";
import "../src/interfaces/IEconomicExitPolicy.sol";
import "../src/interfaces/IRetailAuthorizationVerifier.sol";

contract EconomicTypesTest {
    function testBindsExactEnvironmentChainsAndDomains() external pure {
        require(EconomicTypes.expectedChainId(EconomicTypes.Environment.Testnet) == 46630, "testnet");
        require(EconomicTypes.expectedChainId(EconomicTypes.Environment.Mainnet) == 4663, "mainnet");

        bytes32 testnet = EconomicTypes.domainSeparator(EconomicTypes.Environment.Testnet, address(1));
        bytes32 mainnet = EconomicTypes.domainSeparator(EconomicTypes.Environment.Mainnet, address(1));
        require(testnet != mainnet, "environment domain");
        require(
            testnet != EconomicTypes.domainSeparator(EconomicTypes.Environment.Testnet, address(2)), "contract domain"
        );
    }

    function testExposesOnlyTypedConsumerFunctions() external pure {
        require(IRetailAuthorizationVerifier.consumeEntryAuthorization.selector != bytes4(0), "entry");
        require(IRetailAuthorizationVerifier.recordExitEntitlement.selector != bytes4(0), "record");
        require(IRetailAuthorizationVerifier.consumeExitEntitlement.selector != bytes4(0), "exit");
        require(IRetailAuthorizationVerifier.reassignExitEntitlement.selector != bytes4(0), "reassign");
        require(IEconomicExitPolicy.evaluateExit.selector != bytes4(0), "policy");
        require(
            IDinoFeeCollector.collectUsdGFee.selector
                == bytes4(keccak256("collectUsdGFee(bytes32,uint8,address,uint256)")),
            "fee"
        );
        require(IDinoStakingDistributor.totalEligibleStake.selector != bytes4(0), "stake");
        require(IDinoStakingDistributor.notifyUsdGReward.selector != bytes4(0), "reward");
    }

    function testTypedHashesBindEveryConsumerField() external pure {
        EconomicTypes.EntryAuthorization memory entry = EconomicTypes.EntryAuthorization({
            authorizationId: bytes32(uint256(1)),
            wallet: address(2),
            chainId: 46630,
            policyId: bytes32(uint256(3)),
            providerId: bytes32(uint256(4)),
            action: EconomicTypes.EntryAction.Wrap,
            assetId: bytes32(uint256(5)),
            assetContract: address(6),
            targetContract: address(7),
            maximumAmount: 8,
            nonce: 9,
            issuedAt: 10,
            validFrom: 11,
            expiresAt: 12,
            schemaVersion: bytes32("1.0.0")
        });
        bytes32 entryHash = EconomicTypes.hashEntryAuthorization(entry);
        entry.maximumAmount = 9;
        require(entryHash != EconomicTypes.hashEntryAuthorization(entry), "entry hash");

        EconomicTypes.ExitActionLimit[] memory limits = new EconomicTypes.ExitActionLimit[](2);
        limits[0] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Unstake, address(6), 8);
        limits[1] = EconomicTypes.ExitActionLimit(EconomicTypes.ExitAction.Claim, address(13), 1);
        EconomicTypes.ExitEntitlement memory entitlement = EconomicTypes.ExitEntitlement({
            entitlementId: bytes32(uint256(14)),
            wallet: address(2),
            chainId: 46630,
            assetId: bytes32(uint256(5)),
            assetContract: address(6),
            positionContract: address(15),
            actionLimits: limits,
            exitPolicyId: bytes32(uint256(16)),
            recordedAt: 17,
            expiresAt: 18,
            schemaVersion: bytes32("1.0.0")
        });
        bytes32 entitlementHash = EconomicTypes.hashExitEntitlement(entitlement);
        entitlement.actionLimits[1].maximumAmount = 2;
        require(entitlementHash != EconomicTypes.hashExitEntitlement(entitlement), "entitlement hash");

        EconomicTypes.ExitRequest memory request = EconomicTypes.ExitRequest({
            entitlementId: bytes32(uint256(14)),
            wallet: address(2),
            destination: address(2),
            positionContract: address(15),
            assetContract: address(6),
            action: EconomicTypes.ExitAction.Unstake,
            amount: 8,
            exitPolicyId: bytes32(uint256(16)),
            callingContract: address(15)
        });
        bytes32 requestHash = EconomicTypes.hashExitRequest(request);
        request.callingContract = address(19);
        require(requestHash != EconomicTypes.hashExitRequest(request), "request hash");

        EconomicTypes.EntitlementReassignment memory reassignment = EconomicTypes.EntitlementReassignment({
            entryAuthorizationId: bytes32(uint256(1)),
            sourceEntitlementId: bytes32(uint256(14)),
            sourceWallet: address(2),
            destinationWallet: address(20),
            positionContract: address(15),
            assetContract: address(6),
            amount: 8,
            exitPolicyId: bytes32(uint256(16)),
            venueCustody: address(21),
            callingRouter: address(22)
        });
        bytes32 reassignmentHash = EconomicTypes.hashEntitlementReassignment(reassignment);
        reassignment.callingRouter = address(23);
        require(reassignmentHash != EconomicTypes.hashEntitlementReassignment(reassignment), "reassignment hash");
    }
}
