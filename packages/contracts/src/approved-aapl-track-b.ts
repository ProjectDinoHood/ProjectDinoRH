import {
  approvedStockTokenDefaultSlippageBps,
  createApprovedStockTokenTrackBPolicy
} from './approved-stock-token-track-b.js';

export const approvedAaplDefaultSlippageBps =
  approvedStockTokenDefaultSlippageBps;

export const approvedAaplTrackBPolicy = createApprovedStockTokenTrackBPolicy({
  assetId: '0x00000000000000000000000000000000c2425be3658540dd8e2424cbf3c5c649',
  assetContract: '0xaF3D76f1834A1d425780943C99Ea8A608f8a93f9'
});
