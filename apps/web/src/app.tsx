import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  BrowserRouter,
  Route,
  Routes,
  useSearchParams
} from 'react-router-dom';
import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { Toaster as Sonner } from './components/ui/sonner';
import { Toaster } from './components/ui/toaster';
import { TooltipProvider } from './components/ui/tooltip';
import Index from './pages/Index.tsx';
import NotFound from './pages/NotFound.tsx';
import { DashboardShell } from './components/dashboard/DashboardShell.tsx';
import { DashboardOverviewPage } from './dashboard-overview-page.tsx';
import { AssetsCatalogPage } from './assets-catalog-page.tsx';
import { AssetDetailDashboardPage } from './asset-detail-dashboard-page.tsx';
import { PortfolioDashboardPage } from './portfolio-dashboard-page.tsx';
import { TradePage } from './trade-page.tsx';
import {
  ReceiptDetailDashboardPage,
  ReceiptsDashboardPage
} from './receipts-dashboard-page.tsx';
import { StatusDashboardPage } from './status-dashboard-page.tsx';
import { SettingsDashboardPage } from './settings-dashboard-page.tsx';
import { IntelligencePage } from './intelligence-page.tsx';
import { WalletProvider } from './wallet-context.tsx';
import { PermissionedPoolPage } from './permissioned-pool-page.tsx';
import { I18nProvider, useI18n } from './i18n.tsx';
import { StockTokenComparePage } from './stock-token-compare-page.tsx';

const queryClient = new QueryClient();
const liveUniswapTrading =
  import.meta.env.VITE_DINO_TRACK_B_MODE === 'uniswap_live';

const ScrollToTop = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'auto' });
  }, [pathname]);
  return null;
};

function DashboardView({
  children,
  title,
  eyebrow,
  subtitle
}: {
  children: React.ReactNode;
  title: string;
  eyebrow: string;
  subtitle: string;
}) {
  return (
    <DashboardShell eyebrow={eyebrow} subtitle={subtitle} title={title}>
      {children}
    </DashboardShell>
  );
}

function ReceiptAuditRoute() {
  const [parameters] = useSearchParams();
  return parameters.has('transaction') ? (
    <ReceiptDetailDashboardPage />
  ) : (
    <ReceiptsDashboardPage />
  );
}

function LocalizedRoutes() {
  const { text } = useI18n();
  return (
    <>
      <ScrollToTop />
      <Routes>
        <Route path="/" element={<Index />} />
        <Route
          path="/dashboard"
          element={
            <DashboardView
              eyebrow={text('[ PUBLIC STATUS ]', '[ 公开状态 ]')}
              subtitle={
                liveUniswapTrading
                  ? text(
                      'Validated public observations with live routing subject to current release gates.',
                      '显示经过验证的公开观测数据；实时路由是否可用取决于当前发布门槛。'
                    )
                  : text(
                      'Validated public observations only. No production economic adapter is active in this build.',
                      '仅显示经过验证的公开观测数据。此版本未启用生产环境交易适配器。'
                    )
              }
              title={text('Overview', '概览')}
            >
              <DashboardOverviewPage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/records"
          element={
            <DashboardView
              eyebrow={text(
                '[ PUBLIC CONTRACT DIRECTORY ]',
                '[ 公开合约目录 ]'
              )}
              subtitle={text(
                'Directory inclusion is separate from economic qualification and user eligibility.',
                '目录收录、资产交易条件审核和用户交易资格彼此独立。'
              )}
              title={text('Stock Tokens', '股票代币')}
            >
              <AssetsCatalogPage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/explorer"
          element={
            <DashboardView
              eyebrow={text('[ PUBLIC ASSET DOSSIER ]', '[ 公开资产档案 ]')}
              subtitle={text(
                'Source-labelled contract observations without trading approval claims.',
                '展示注明来源的合约观测数据，不构成任何交易批准声明。'
              )}
              title={text('Asset details', '资产详情')}
            >
              <AssetDetailDashboardPage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/verify"
          element={
            <DashboardView
              eyebrow={text(
                '[ CONNECTED PUBLIC ADDRESS ]',
                '[ 已连接的公开地址 ]'
              )}
              subtitle={text(
                'Read public holdings without identity binding, custody, or signing.',
                '无需绑定身份、托管资产或签名，即可读取公开持仓。'
              )}
              title={text('Portfolio', '投资组合')}
            >
              <PortfolioDashboardPage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/compare"
          element={
            <DashboardView
              eyebrow={text(
                '[ LIVE PUBLIC MARKET COMPARISON ]',
                '[ 实时公开市场对比 ]'
              )}
              subtitle={text(
                'Compare finalized, indexed pool observations. Historical data is not an executable quote or recommendation.',
                '对比已最终确认并编入索引的流动性池观测数据。历史数据并非可执行报价或投资建议。'
              )}
              title={text('Compare', '对比')}
            >
              <StockTokenComparePage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/disputes"
          element={
            <DashboardView
              eyebrow={text(
                '[ NON-CUSTODIAL EXECUTION ]',
                '[ 非托管交易执行 ]'
              )}
              subtitle={
                liveUniswapTrading
                  ? text(
                      'Live on-chain quotes. Your wallet reviews and sends every transaction.',
                      '实时链上报价。每笔交易均由您的钱包审核并发送。'
                    )
                  : text(
                      'Synthetic testnet flow only. Your wallet reviews and sends every transaction.',
                      '仅提供模拟测试网流程。每笔交易均由您的钱包审核并发送。'
                    )
              }
              title={text('Stock Tokens', '股票代币')}
            >
              <TradePage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/audit"
          element={
            <DashboardView
              eyebrow={text(
                '[ PUBLIC TRANSACTION RECEIPTS ]',
                '[ 公开交易凭证 ]'
              )}
              subtitle={text(
                'Read-only finality evidence; no transaction authority.',
                '仅提供只读的最终确认凭证，不授予任何交易权限。'
              )}
              title={text('Receipts', '交易凭证')}
            >
              <ReceiptAuditRoute />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/api"
          element={
            <DashboardView
              eyebrow={text('[ OBSERVATION PLANE ]', '[ 观测层 ]')}
              subtitle={text(
                'Configured public service health and fail-closed capability state.',
                '显示已配置公共服务的运行状况，以及故障时默认拒绝的功能状态。'
              )}
              title={text('Network status', '网络状态')}
            >
              <StatusDashboardPage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/intelligence"
          element={
            <DashboardView
              eyebrow={text(
                '[ EVIDENCE-BACKED RESEARCH ]',
                '[ 基于证据的研究 ]'
              )}
              subtitle={text(
                'Current sources and explicit uncertainty. Research support only.',
                '提供最新来源并明确标注不确定性，仅供研究参考。'
              )}
              title="DINO Intelligence"
            >
              <IntelligencePage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/pools"
          element={
            <DashboardView
              eyebrow={text('[ DINO / WETH MARKET ]', '[ DINO / WETH 市场 ]')}
              subtitle={text(
                'Swap and provide liquidity through an on-chain permissioned Uniswap v4 pool.',
                '通过链上权限控制型 Uniswap v4 流动性池进行兑换或提供流动性。'
              )}
              title={text('Pool Market Desk', '流动性池市场')}
            >
              <PermissionedPoolPage />
            </DashboardView>
          }
        />
        <Route
          path="/dashboard/settings"
          element={
            <DashboardView
              eyebrow={text('[ PRODUCT BOUNDARY ]', '[ 产品边界 ]')}
              subtitle={text(
                'User-controlled wallet and false-by-default execution state.',
                '钱包由用户自行控制；交易执行功能默认关闭。'
              )}
              title={text('Settings', '设置')}
            >
              <SettingsDashboardPage />
            </DashboardView>
          }
        />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </>
  );
}

const App = () => (
  <I18nProvider>
    <QueryClientProvider client={queryClient}>
      <WalletProvider>
        <TooltipProvider>
          <Toaster />
          <Sonner />
          <BrowserRouter
            future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
          >
            <LocalizedRoutes />
          </BrowserRouter>
        </TooltipProvider>
      </WalletProvider>
    </QueryClientProvider>
  </I18nProvider>
);

export default App;
