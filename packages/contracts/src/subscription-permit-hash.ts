import {
  hashTypedData,
  keccak256,
  stringToHex,
  type Address,
  type Hex
} from 'viem';
import type { SubscriptionPermit } from './subscription-permit.js';

export function hashSubscriptionPermit(
  permit: SubscriptionPermit,
  verifyingContract: Address
): Hex {
  return hashTypedData({
    domain: {
      name: permit.domain.name,
      version: permit.domain.version,
      chainId: permit.domain.chainId,
      verifyingContract
    },
    primaryType: 'SubscriptionPermit',
    types: {
      SubscriptionPermit: [
        { name: 'permitId', type: 'bytes32' },
        { name: 'nonce', type: 'bytes32' },
        { name: 'offeringId', type: 'bytes32' },
        { name: 'investor', type: 'address' },
        { name: 'asset', type: 'address' },
        { name: 'paymentToken', type: 'address' },
        { name: 'proceeds', type: 'address' },
        { name: 'assetAmount', type: 'uint256' },
        { name: 'paymentAmount', type: 'uint256' },
        { name: 'cap', type: 'uint256' },
        { name: 'policyEpoch', type: 'uint256' },
        { name: 'termsVersion', type: 'bytes32' },
        { name: 'validAfter', type: 'uint256' },
        { name: 'deadline', type: 'uint256' }
      ]
    },
    message: {
      permitId: keccak256(stringToHex(permit.permitId)),
      nonce: keccak256(stringToHex(permit.nonce)),
      offeringId: keccak256(stringToHex(permit.offeringId)),
      investor: permit.investor as Address,
      asset: permit.asset as Address,
      paymentToken: permit.paymentToken as Address,
      proceeds: permit.proceeds as Address,
      assetAmount: BigInt(permit.assetAmount),
      paymentAmount: BigInt(permit.paymentAmount),
      cap: BigInt(permit.cap),
      policyEpoch: BigInt(permit.policyEpoch),
      termsVersion: keccak256(stringToHex(permit.termsVersion)),
      validAfter: BigInt(Date.parse(permit.validAfter) / 1000),
      deadline: BigInt(Date.parse(permit.deadline) / 1000)
    }
  });
}
