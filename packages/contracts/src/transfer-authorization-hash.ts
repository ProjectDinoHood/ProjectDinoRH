import {
  hashTypedData,
  keccak256,
  stringToHex,
  type Address,
  type Hex
} from 'viem';
import type { TransferAuthorization } from './transfer-authorization.js';

export function hashTransferAuthorization(
  authorization: TransferAuthorization,
  verifyingContract: Address
): Hex {
  return hashTypedData({
    domain: {
      name: authorization.domain.name,
      version: authorization.domain.version,
      chainId: authorization.domain.chainId,
      verifyingContract
    },
    primaryType: 'TransferAuthorization',
    types: {
      TransferAuthorization: [
        { name: 'authorizationId', type: 'bytes32' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'offeringId', type: 'bytes32' },
        { name: 'sender', type: 'address' },
        { name: 'recipient', type: 'address' },
        { name: 'asset', type: 'address' },
        { name: 'policyContract', type: 'address' },
        { name: 'amount', type: 'uint256' },
        { name: 'category', type: 'bytes32' },
        { name: 'caseId', type: 'bytes32' },
        { name: 'policyEpoch', type: 'uint256' },
        { name: 'recordkeeperRef', type: 'bytes32' },
        { name: 'policyVersion', type: 'bytes32' },
        { name: 'termsVersion', type: 'bytes32' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
      ]
    },
    message: {
      authorizationId: keccak256(stringToHex(authorization.authorizationId)),
      nonce: keccak256(stringToHex(authorization.nonce)),
      offeringId: keccak256(stringToHex(authorization.offeringId)),
      sender: authorization.sender as Address,
      recipient: authorization.recipient as Address,
      asset: authorization.asset as Address,
      policyContract: authorization.policyContract as Address,
      amount: BigInt(authorization.amount),
      category: keccak256(stringToHex(authorization.category)),
      caseId: keccak256(stringToHex(authorization.caseId)),
      policyEpoch: BigInt(authorization.policyEpoch),
      recordkeeperRef: keccak256(stringToHex(authorization.recordkeeperRef)),
      policyVersion: keccak256(stringToHex(authorization.policyVersion)),
      termsVersion: keccak256(stringToHex(authorization.termsVersion)),
      validAfter: BigInt(Date.parse(authorization.validAfter) / 1000),
      deadline: BigInt(Date.parse(authorization.deadline) / 1000)
    }
  });
}
