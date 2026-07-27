import { createDirectoryClient } from './api.js';

const uniswapLive = import.meta.env.VITE_DINO_TRACK_B_MODE === 'uniswap_live';
export const directoryEnvironment = uniswapLive
  ? ('mainnet' as const)
  : ('testnet' as const);
export const directoryChainId = uniswapLive
  ? (4_663 as const)
  : (46_630 as const);

export const directoryClient = createDirectoryClient({
  environment: directoryEnvironment
});
