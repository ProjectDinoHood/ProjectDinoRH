// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

import "../src/TransferAuthorizationTypes.sol";

interface Vm {
    function addr(uint256 privateKey) external returns (address);
    function sign(uint256 privateKey, bytes32 digest) external returns (uint8, bytes32, bytes32);
}

contract TransferAuthorizationTypesTest {
    Vm private constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    function testDomainSeparatesChainAndContract() external pure {
        bytes32 first = TransferAuthorizationTypes.domainSeparator(4663, address(0x1));
        require(first != TransferAuthorizationTypes.domainSeparator(4664, address(0x1)), "chain");
        require(first != TransferAuthorizationTypes.domainSeparator(4663, address(0x2)), "contract");
    }

    function testStructHashChangesWithAmount() external pure {
        bytes32 first = TransferAuthorizationTypes.structHash(
            bytes32("id"),
            bytes32("nonce"),
            bytes32("offering"),
            address(1),
            address(2),
            address(3),
            address(5),
            100,
            bytes32("category"),
            bytes32("case"),
            3,
            bytes32("recordkeeper"),
            bytes32("policy"),
            bytes32("terms"),
            1,
            2
        );
        bytes32 second = TransferAuthorizationTypes.structHash(
            bytes32("id"),
            bytes32("nonce"),
            bytes32("offering"),
            address(1),
            address(2),
            address(3),
            address(5),
            101,
            bytes32("category"),
            bytes32("case"),
            3,
            bytes32("recordkeeper"),
            bytes32("policy"),
            bytes32("terms"),
            1,
            2
        );
        require(first != second, "amount");
    }

    function testMatchesTypeScriptVector() external pure {
        bytes32 value = TransferAuthorizationTypes.digest(
            TransferAuthorizationTypes.domainSeparator(4663, address(0x4)),
            TransferAuthorizationTypes.structHash(
                keccak256(bytes("transfer:synthetic:hash")),
                keccak256(bytes("nonce:synthetic:hash")),
                keccak256(bytes("offering:synthetic:hash")),
                address(1),
                address(2),
                address(3),
                address(5),
                100,
                keccak256(bytes("category:synthetic:hash")),
                keccak256(bytes("case:synthetic:hash")),
                3,
                keccak256(bytes("recordkeeper:synthetic:hash")),
                keccak256(bytes("policy:synthetic:hash")),
                keccak256(bytes("terms:synthetic:hash")),
                1784332800,
                1784333700
            )
        );
        require(value == 0x649ee5a1e9d89c7ba098b46c1d15eeb38eb951cd98d1aabe6ab5fa78575e325b, "parity");
    }

    function testRecoversOnlyExactSyntheticSignerForExactDigest() external {
        bytes32 authorizationHash = TransferAuthorizationTypes.structHash(
            keccak256(bytes("transfer:synthetic:hash")),
            keccak256(bytes("nonce:synthetic:hash")),
            keccak256(bytes("offering:synthetic:hash")),
            address(1),
            address(2),
            address(3),
            address(5),
            100,
            keccak256(bytes("category:synthetic:hash")),
            keccak256(bytes("case:synthetic:hash")),
            3,
            keccak256(bytes("recordkeeper:synthetic:hash")),
            keccak256(bytes("policy:synthetic:hash")),
            keccak256(bytes("terms:synthetic:hash")),
            1784332800,
            1784333700
        );
        bytes32 signedDigest = TransferAuthorizationTypes.digest(
            TransferAuthorizationTypes.domainSeparator(4663, address(0x4)), authorizationHash
        );
        uint256 privateKey = 1;
        (uint8 v, bytes32 r, bytes32 s) = vm.sign(privateKey, signedDigest);

        bytes32 alteredFieldDigest = TransferAuthorizationTypes.digest(
            TransferAuthorizationTypes.domainSeparator(4663, address(0x4)),
            TransferAuthorizationTypes.structHash(
                keccak256(bytes("transfer:synthetic:hash")),
                keccak256(bytes("nonce:synthetic:hash")),
                keccak256(bytes("offering:synthetic:hash")),
                address(1),
                address(2),
                address(3),
                address(5),
                101,
                keccak256(bytes("category:synthetic:hash")),
                keccak256(bytes("case:synthetic:hash")),
                3,
                keccak256(bytes("recordkeeper:synthetic:hash")),
                keccak256(bytes("policy:synthetic:hash")),
                keccak256(bytes("terms:synthetic:hash")),
                1784332800,
                1784333700
            )
        );
        bytes32 alteredDomainDigest = TransferAuthorizationTypes.digest(
            TransferAuthorizationTypes.domainSeparator(4664, address(0x4)), authorizationHash
        );

        require(TransferAuthorizationTypes.recoversTo(signedDigest, v, r, s, vm.addr(privateKey)), "signer mismatch");
        require(!TransferAuthorizationTypes.recoversTo(signedDigest, v, r, s, address(0x6)), "wrong signer accepted");
        require(
            !TransferAuthorizationTypes.recoversTo(alteredFieldDigest, v, r, s, vm.addr(privateKey)),
            "altered field accepted"
        );
        require(
            !TransferAuthorizationTypes.recoversTo(alteredDomainDigest, v, r, s, vm.addr(privateKey)),
            "altered domain accepted"
        );
        require(
            !TransferAuthorizationTypes.recoversTo(signedDigest, v, bytes32(uint256(r) ^ 1), s, vm.addr(privateKey)),
            "altered signature accepted"
        );
        bytes32 highS = bytes32(0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFEBAAEDCE6AF48A03BBFD25E8CD0364141 - uint256(s));
        uint8 flippedV = v == 27 ? 28 : 27;
        require(
            !TransferAuthorizationTypes.recoversTo(signedDigest, flippedV, r, highS, vm.addr(privateKey)),
            "malleated signature accepted"
        );
        require(
            !TransferAuthorizationTypes.recoversTo(signedDigest, 0, bytes32(0), bytes32(0), vm.addr(privateKey)),
            "malformed signature accepted"
        );
        require(!TransferAuthorizationTypes.recoversTo(signedDigest, v, r, s, address(0)), "zero signer accepted");
    }
}
