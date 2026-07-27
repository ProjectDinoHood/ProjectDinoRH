// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

library TransferAuthorizationTypes {
    string internal constant DOMAIN_NAME = "PROJECT DINO Transfer";
    string internal constant DOMAIN_VERSION = "1";
    bytes32 internal constant TYPE_HASH = keccak256(
        "TransferAuthorization(bytes32 authorizationId,bytes32 nonce,bytes32 offeringId,address sender,address recipient,address asset,address policyContract,uint256 amount,bytes32 category,bytes32 caseId,uint256 policyEpoch,bytes32 recordkeeperRef,bytes32 policyVersion,bytes32 termsVersion,uint256 validAfter,uint256 deadline)"
    );
    uint256 private constant MAX_VALID_S = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0;

    function domainSeparator(uint256 chainId, address verifyingContract) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                keccak256("EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)"),
                keccak256(bytes(DOMAIN_NAME)),
                keccak256(bytes(DOMAIN_VERSION)),
                chainId,
                verifyingContract
            )
        );
    }

    function structHash(
        bytes32 authorizationId,
        bytes32 nonce,
        bytes32 offeringId,
        address sender,
        address recipient,
        address asset,
        address policyContract,
        uint256 amount,
        bytes32 category,
        bytes32 caseId,
        uint256 policyEpoch,
        bytes32 recordkeeperRef,
        bytes32 policyVersion,
        bytes32 termsVersion,
        uint256 validAfter,
        uint256 deadline
    ) internal pure returns (bytes32) {
        return keccak256(
            abi.encode(
                TYPE_HASH,
                authorizationId,
                nonce,
                offeringId,
                sender,
                recipient,
                asset,
                policyContract,
                amount,
                category,
                caseId,
                policyEpoch,
                recordkeeperRef,
                policyVersion,
                termsVersion,
                validAfter,
                deadline
            )
        );
    }

    function digest(bytes32 domain, bytes32 authorizationHash) internal pure returns (bytes32) {
        return keccak256(abi.encodePacked("\x19\x01", domain, authorizationHash));
    }

    function recoversTo(bytes32 signedDigest, uint8 v, bytes32 r, bytes32 s, address expected)
        internal
        pure
        returns (bool)
    {
        return expected != address(0) && (v == 27 || v == 28) && uint256(s) <= MAX_VALID_S
            && ecrecover(signedDigest, v, r, s) == expected;
    }
}
