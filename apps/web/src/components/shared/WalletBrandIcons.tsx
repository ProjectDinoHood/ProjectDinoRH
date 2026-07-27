import React from 'react';
import type { WalletId } from '@/hooks/useMetaMask';

type IconProps = { className?: string };

/**
 * Official wallet brand marks. Sourced from each project's verified brand
 * avatar and vendored locally under /public/images/wallets so the picker
 * carries no runtime dependency on an external image host.
 */
function brandIcon(src: string, alt: string): React.FC<IconProps> {
  const Icon: React.FC<IconProps> = ({ className }) => (
    <img
      src={src}
      alt={alt}
      className={className}
      draggable={false}
      loading="lazy"
      decoding="async"
    />
  );
  Icon.displayName = `${alt}Icon`;
  return Icon;
}

export const MetaMaskIcon = brandIcon(
  '/images/wallets/metamask.png',
  'MetaMask'
);
export const PhantomIcon = brandIcon('/images/wallets/phantom.png', 'Phantom');
export const CoinbaseIcon = brandIcon(
  '/images/wallets/coinbase.png',
  'Coinbase Wallet'
);

export const walletGlyph: Record<WalletId, React.FC<IconProps>> = {
  metamask: MetaMaskIcon,
  phantom: PhantomIcon,
  coinbase: CoinbaseIcon
};
