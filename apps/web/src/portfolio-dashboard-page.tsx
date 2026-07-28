import { useQuery } from '@tanstack/react-query';
import { Link2, RotateCcw, Wallet } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatUnits } from 'viem';
import { directoryChainId, directoryClient } from './directory-runtime.js';
import { formatDateTime } from './display.js';
import { useI18n } from './i18n';
import { shortAddress, useWallet } from './wallet-context.js';

function Panel({
  eyebrow,
  title,
  children,
  className = '',
  bodyClassName = ''
}: {
  eyebrow: string;
  title: string;
  children: ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div
      className={`flex flex-col overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md ${className}`}
    >
      <div className="shrink-0 border-b border-[var(--dash-border-2)] px-4 py-3">
        <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
          {eyebrow}
        </div>
        <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
          {title}
        </h3>
      </div>
      <div className={`min-h-0 flex-1 px-4 py-4 ${bodyClassName}`}>
        {children}
      </div>
    </div>
  );
}

export function PortfolioDashboardPage() {
  const { locale, text } = useI18n();
  const wallet = useWallet();
  const directory = useQuery({
    queryKey: ['directory-holdings-targets'],
    queryFn: () => directoryClient.list({ limit: 100, states: ['verified'] }),
    retry: false
  });
  const directoryItems = directory.data?.items ?? [];
  const referenceBlocks = new Set(
    directoryItems.map((item) => item.referenceBlock)
  );
  const referenceBlock =
    referenceBlocks.size === 1 ? directoryItems[0]?.referenceBlock : undefined;
  const chainMatches = wallet.chainId === directoryChainId;
  const holdings = useQuery({
    queryKey: [
      'directory-holdings',
      wallet.address,
      wallet.chainId,
      referenceBlock,
      directoryItems.map((item) => item.assetId).join('|')
    ],
    queryFn: () =>
      directoryClient.holdings({
        address: wallet.address!,
        chainId: directoryChainId,
        blockNumber: referenceBlock!,
        targets: directoryItems.map((item) => ({
          assetId: item.assetId,
          symbol: item.symbol,
          contractAddress: item.contractAddress
        }))
      }),
    enabled:
      wallet.address !== null &&
      chainMatches &&
      directoryItems.length > 0 &&
      referenceBlock !== undefined,
    retry: false
  });

  if (!wallet.address) {
    return (
      <Panel
        className="mx-auto max-w-2xl"
        eyebrow={text('Public address', '公共地址')}
        title={text('Connect a wallet', '连接钱包')}
      >
        <p className="text-[13px] leading-6 text-[var(--dash-t2)]">
          {text(
            'Connection shares only the selected public address and chain with this browser. DINO never requests a login signature, private key, or seed phrase.',
            '连接仅会向此浏览器提供所选公共地址和链信息。DINO 不会请求登录签名、私钥或助记词。'
          )}
        </p>
        <button
          className="mt-5 inline-flex h-11 items-center gap-2 rounded-lg border border-[var(--dash-accent-border)] bg-[var(--dash-accent-bg)] px-5 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dash-accent)] transition-opacity hover:opacity-80 disabled:cursor-not-allowed disabled:opacity-60"
          disabled={wallet.connecting || !wallet.installed}
          onClick={() => void wallet.connect()}
          type="button"
        >
          <Wallet className="h-4 w-4" />
          {wallet.connecting
            ? text('Connecting…', '正在连接…')
            : wallet.installed
              ? text('Connect injected wallet', '连接注入式钱包')
              : text('No wallet detected', '未检测到钱包')}
        </button>
        {wallet.error ? (
          <p className="mb-0 mt-3 text-xs text-[#f0b429]" role="alert">
            {wallet.error}
          </p>
        ) : null}
      </Panel>
    );
  }

  return (
    <>
      <div className="grid grid-cols-12 gap-4 lg:gap-5">
        <div className="col-span-12 lg:col-span-5">
          <Panel
            className="lg:h-[36rem]"
            eyebrow={text('Connected wallet', '已连接的钱包')}
            title={shortAddress(wallet.address)}
          >
            <div className="break-all rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 font-mono text-xs text-[var(--dash-t2)]">
              {wallet.address}
            </div>
            <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
              <WalletFact
                label={text('Wallet chain', '钱包所在链')}
                value={String(wallet.chainId ?? text('Unknown', '未知'))}
              />
              <WalletFact
                label={text('Required chain', '所需链')}
                value={String(directoryChainId)}
              />
              <WalletFact
                label={text('Custody', '托管方式')}
                value={text('User wallet', '用户钱包')}
              />
              <WalletFact
                label={text('Eligibility', '交易资格')}
                value={text('Not established', '尚未确认')}
              />
            </dl>
            <button
              className="mt-5 rounded-lg border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
              onClick={wallet.disconnect}
              type="button"
            >
              {text('Disconnect locally', '仅在本地断开连接')}
            </button>
            <p className="mb-0 mt-4 text-xs leading-5 text-[var(--dash-t3)]">
              {text(
                'DINO does not switch chains. Change network in your wallet, then the passive session will update.',
                'DINO 不会主动切换链。请在钱包中切换网络，随后被动会话会自动更新。'
              )}
            </p>
          </Panel>
        </div>

        <div className="col-span-12 lg:col-span-7">
          <Panel
            bodyClassName="flex flex-col"
            className="lg:h-[36rem]"
            eyebrow={text('Validated public read', '经验证的公共读取')}
            title={text(
              'Observed Stock Token holdings',
              '观测到的股票代币持仓'
            )}
          >
            {!chainMatches ? (
              <HoldingsState>
                {text(
                  `The connected wallet is not on required chain ${directoryChainId}. No chain-switch request was sent.`,
                  `已连接的钱包不在所需网络 ${directoryChainId} 上。DINO 未发送切链请求。`
                )}
              </HoldingsState>
            ) : null}
            {directory.isPending ? (
              <HoldingsState>
                {text(
                  'Loading verified directory targets…',
                  '正在加载已验证的目录目标…'
                )}
              </HoldingsState>
            ) : null}
            {directory.isError ? (
              <HoldingsState>
                <p className="m-0">
                  {text(
                    'The verified directory is unavailable.',
                    '已验证目录暂不可用。'
                  )}
                </p>
                <RetryButton retry={() => void directory.refetch()} />
              </HoldingsState>
            ) : null}
            {directory.data && directoryItems.length === 0 ? (
              <HoldingsState>
                {text(
                  'No verified Stock Token targets are available. No holdings request was sent.',
                  '当前没有已验证的股票代币目标，因此未发送持仓查询。'
                )}
              </HoldingsState>
            ) : null}
            {directoryItems.length > 0 && referenceBlock === undefined ? (
              <HoldingsState>
                {text(
                  'Directory targets do not share one reference block. Holdings fail closed.',
                  '目录目标没有共同的参考区块，因此持仓查询默认拒绝。'
                )}
              </HoldingsState>
            ) : null}
            {holdings.isPending && holdings.fetchStatus !== 'idle' ? (
              <HoldingsState>
                {text(
                  'Reading the connected public address…',
                  '正在读取已连接的公共地址…'
                )}
              </HoldingsState>
            ) : null}
            {holdings.isError ? (
              <HoldingsState>
                <p className="m-0">
                  {text(
                    'Validated public holdings are unavailable.',
                    '经验证的公共持仓暂不可用。'
                  )}
                </p>
                <RetryButton retry={() => void holdings.refetch()} />
              </HoldingsState>
            ) : null}
            {holdings.data ? (
              <div className="flex min-h-0 flex-1 flex-col">
                <div
                  aria-label={text(
                    'Observed Stock Token holdings',
                    '观测到的股票代币持仓'
                  )}
                  className="grid max-h-[28rem] gap-3 overflow-y-auto overscroll-contain pr-1 lg:max-h-none lg:min-h-0 lg:flex-1"
                  role="region"
                  tabIndex={0}
                >
                  {holdings.data.assets.map((holding) => (
                    <div
                      className="flex items-center justify-between gap-4 rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3"
                      key={holding.assetId}
                    >
                      <div>
                        <div className="text-sm font-bold uppercase text-[var(--dash-text)]">
                          {holding.symbol}
                        </div>
                        <div className="mt-1 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                          {text('Reference block', '参考区块')}{' '}
                          {holdings.data.blockNumber}
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="font-mono text-lg font-bold tabular-nums text-[var(--dash-text)]">
                          {formatBalance(holding.balance, holding.decimals)}
                        </div>
                        <div className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                          {text('Public onchain balance', '公开链上余额')}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
                <div className="mt-3 flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-[var(--dash-border-2)] pt-3 font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
                  <span>
                    {text('Provider', '提供商')} {holdings.data.providerId} ·{' '}
                    {text('chain', '链')} {holdings.data.chainId}
                  </span>
                  <time dateTime={holdings.data.checkedAt}>
                    {formatDateTime(holdings.data.checkedAt, locale)}
                  </time>
                </div>
              </div>
            ) : null}
          </Panel>
        </div>
      </div>

      <div className="mt-5 rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] px-5 py-4 text-xs leading-5 text-[var(--dash-t2)] backdrop-blur-md">
        <Link2 className="mr-2 inline h-4 w-4" />
        {text(
          'Holdings are public balance observations, not proof of beneficial ownership or user eligibility. DINO cannot move them.',
          '持仓数据是公开余额观测结果，不能证明实际受益所有权或用户交易资格。DINO 无法移动这些资产。'
        )}
      </div>
    </>
  );
}

function WalletFact({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-[var(--dash-border)] bg-[var(--dash-hover)] p-3">
      <dt className="font-mono text-[9px] uppercase tracking-widest text-[var(--dash-t3)]">
        {label}
      </dt>
      <dd className="mb-0 ml-0 mt-2 font-mono text-[13px] font-semibold tabular-nums text-[var(--dash-text)]">
        {value}
      </dd>
    </div>
  );
}

function RetryButton({ retry }: { retry: () => void }) {
  const { text } = useI18n();
  return (
    <button
      className="mt-4 inline-flex items-center gap-2 rounded-lg border border-[var(--dash-border)] px-4 py-2 font-mono text-[10px] font-bold uppercase tracking-widest text-[var(--dash-t2)] transition-colors hover:bg-[var(--dash-hover)] hover:text-[var(--dash-text)]"
      onClick={retry}
      type="button"
    >
      <RotateCcw className="h-3.5 w-3.5" /> {text('Retry', '重试')}
    </button>
  );
}

function HoldingsState({ children }: { children: ReactNode }) {
  return (
    <div className="rounded-lg border border-[var(--dash-border-2)] bg-[var(--dash-hover)] px-4 py-6 text-[13px] leading-6 text-[var(--dash-t2)]">
      {children}
    </div>
  );
}

function formatBalance(value: string, decimals: number) {
  try {
    return formatUnits(BigInt(value), decimals);
  } catch {
    return value;
  }
}
