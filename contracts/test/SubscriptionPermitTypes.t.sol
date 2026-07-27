// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/SubscriptionPermitTypes.sol";

interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8, bytes32, bytes32);
}

contract SubscriptionPermitTypesTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function permitHash(uint256 assetAmount) private pure returns (bytes32) {
        return SubscriptionPermitTypes.structHash(
            bytes32("permit"),
            bytes32("nonce"),
            bytes32("offering"),
            address(0x1),
            address(0x2),
            address(0x3),
            address(0x4),
            assetAmount,
            250,
            1000,
            3,
            bytes32("terms"),
            1,
            2
        );
    }

    function testDomainSeparatesChainAndContract() external pure {
        bytes32 first = SubscriptionPermitTypes.domainSeparator(4663, address(0x1));
        bytes32 second = SubscriptionPermitTypes.domainSeparator(4664, address(0x1));
        bytes32 third = SubscriptionPermitTypes.domainSeparator(4663, address(0x2));
        require(first != second && first != third, "domain separation failed");
    }

    function testTypeHashIsDeterministic() external pure {
        require(SubscriptionPermitTypes.TYPE_HASH == SubscriptionPermitTypes.TYPE_HASH, "type hash changed");
    }

    function testRecoversOnlyExactSyntheticSignerForExactDigest() external {
        bytes32 signedDigest = SubscriptionPermitTypes.digest(
            SubscriptionPermitTypes.domainSeparator(4663, address(0x5)), permitHash(100)
        );
        uint256 privateKey = 1;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, signedDigest);

        bytes32 alteredFieldDigest = SubscriptionPermitTypes.digest(
            SubscriptionPermitTypes.domainSeparator(4663, address(0x5)), permitHash(101)
        );
        bytes32 alteredDomainDigest = SubscriptionPermitTypes.digest(
            SubscriptionPermitTypes.domainSeparator(4664, address(0x5)), permitHash(100)
        );

        require(SubscriptionPermitTypes.recoversTo(signedDigest, v, r, s, vm.addr(privateKey)), "signer mismatch");
        require(!SubscriptionPermitTypes.recoversTo(signedDigest, v, r, s, address(0x6)), "wrong signer accepted");
        require(
            !SubscriptionPermitTypes.recoversTo(alteredFieldDigest, v, r, s, vm.addr(privateKey)),
            "altered field accepted"
        );
        require(
            !SubscriptionPermitTypes.recoversTo(alteredDomainDigest, v, r, s, vm.addr(privateKey)),
            "altered domain accepted"
        );
        require(
            !SubscriptionPermitTypes.recoversTo(signedDigest, v, bytes32(uint256(r) ^ 1), s, vm.addr(privateKey)),
            "altered signature accepted"
        );
    }

    function testRejectsNonCanonicalAndZeroExpectedSigner() external {
        bytes32 signedDigest = SubscriptionPermitTypes.digest(
            SubscriptionPermitTypes.domainSeparator(4663, address(0x5)), permitHash(100)
        );
        uint256 privateKey = 1;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, signedDigest);
        bytes32 highS = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;

        require(
            !SubscriptionPermitTypes.recoversTo(signedDigest, flippedV, r, highS, vm.addr(privateKey)),
            "malleated signature accepted"
        );
        require(
            !SubscriptionPermitTypes.recoversTo(signedDigest, 0, bytes32(0), bytes32(0), vm.addr(privateKey)),
            "malformed signature accepted"
        );
        require(!SubscriptionPermitTypes.recoversTo(signedDigest, v, r, s, address(0)), "zero signer accepted");
    }
}
