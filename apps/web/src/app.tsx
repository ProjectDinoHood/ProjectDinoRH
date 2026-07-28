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

const App = () => (
  <QueryClientProvider client={queryClient}>
    <WalletProvider>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter
          future={{ v7_relativeSplatPath: true, v7_startTransition: true }}
        >
          <ScrollToTop />
          <Routes>
            <Route path="/" element={<Index />} />
            <Route
              path="/dashboard"
              element={
                <DashboardView
                  eyebrow="[ PUBLIC STATUS ]"
                  subtitle="Validated public observations only. No production economic adapter is active."
                  title="Overview"
                >
                  <DashboardOverviewPage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/records"
              element={
                <DashboardView
                  eyebrow="[ PUBLIC CONTRACT DIRECTORY ]"
                  subtitle="Directory inclusion is separate from economic qualification and user eligibility."
                  title="Stock Tokens"
                >
                  <AssetsCatalogPage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/explorer"
              element={
                <DashboardView
                  eyebrow="[ PUBLIC ASSET DOSSIER ]"
                  subtitle="Source-labelled contract observations without trading approval claims."
                  title="Asset details"
                >
                  <AssetDetailDashboardPage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/verify"
              element={
                <DashboardView
                  eyebrow="[ CONNECTED PUBLIC ADDRESS ]"
                  subtitle="Read public holdings without identity binding, custody, or signing."
                  title="Portfolio"
                >
                  <PortfolioDashboardPage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/disputes"
              element={
                <DashboardView
                  eyebrow="[ NON-CUSTODIAL EXECUTION ]"
                  subtitle={
                    liveUniswapTrading
                      ? 'Live on-chain quotes. Your wallet reviews and sends every transaction.'
                      : 'Synthetic testnet flow only. Your wallet reviews and sends every transaction.'
                  }
                  title="Stock Tokens"
                >
                  <TradePage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/audit"
              element={
                <DashboardView
                  eyebrow="[ PUBLIC TRANSACTION RECEIPTS ]"
                  subtitle="Read-only finality evidence; no transaction authority."
                  title="Receipts"
                >
                  <ReceiptAuditRoute />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/api"
              element={
                <DashboardView
                  eyebrow="[ OBSERVATION PLANE ]"
                  subtitle="Configured public service health and fail-closed capability state."
                  title="Network status"
                >
                  <StatusDashboardPage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/intelligence"
              element={
                <DashboardView
                  eyebrow="[ EVIDENCE-BACKED RESEARCH ]"
                  subtitle="Current sources and explicit uncertainty. Research support only."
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
                  eyebrow="[ DINO / WETH MARKET ]"
                  subtitle="Swap and provide liquidity through an on-chain permissioned Uniswap v4 pool."
                  title="Pool Market Desk"
                >
                  <PermissionedPoolPage />
                </DashboardView>
              }
            />
            <Route
              path="/dashboard/settings"
              element={
                <DashboardView
                  eyebrow="[ PRODUCT BOUNDARY ]"
                  subtitle="User-controlled wallet and false-by-default execution state."
                  title="Settings"
                >
                  <SettingsDashboardPage />
                </DashboardView>
              }
            />
            <Route path="*" element={<NotFound />} />
          </Routes>
        </BrowserRouter>
      </TooltipProvider>
    </WalletProvider>
  </QueryClientProvider>
);

export default App;
