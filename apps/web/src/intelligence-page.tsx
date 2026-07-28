import type {
  IntelligenceMessage,
  IntelligenceResponse
} from '@project-dino/contracts/intelligence';
import type { RobinhoodStockToken } from '@project-dino/contracts/robinhood-stock-tokens';
import { useQuery } from '@tanstack/react-query';
import {
  ArrowUpRight,
  BrainCircuit,
  LoaderCircle,
  Search,
  Send,
  ShieldCheck
} from 'lucide-react';
import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ApiClientError,
  createIntelligenceClient,
  createRobinhoodStockTokenClient
} from './api.js';
import { enumLabel } from './display.js';
import { useI18n } from './i18n';

const stockTokenClient = createRobinhoodStockTokenClient();
const intelligenceClient = createIntelligenceClient();

const suggestedQuestions = [
  {
    en: 'What changed recently for the underlying company?',
    zh: '最近标的公司发生了哪些变化？'
  },
  {
    en: 'What are the biggest risks and unknowns?',
    zh: '最大的风险和未知因素是什么？'
  },
  {
    en: 'How is the token different from the underlying stock?',
    zh: '该代币与标的股票有何不同？'
  }
];

const companyDomains: Readonly<Record<string, string>> = {
  AAPL: 'apple.com',
  AAOI: 'ao-inc.com',
  AMD: 'amd.com',
  AMAT: 'appliedmaterials.com',
  AMZN: 'amazon.com',
  APLD: 'applieddigital.com',
  ASML: 'asml.com',
  ASTS: 'ast-science.com',
  AVGO: 'broadcom.com',
  BA: 'boeing.com',
  BABA: 'alibabagroup.com',
  BE: 'bloomenergy.com',
  CBRS: 'cerebras.ai',
  CCL: 'carnival.com',
  CELH: 'celsius.com',
  CLSK: 'cleanspark.com',
  COIN: 'coinbase.com',
  COST: 'costco.com',
  CRCL: 'circle.com',
  CRWD: 'crowdstrike.com',
  CRWV: 'coreweave.com',
  DDOG: 'datadoghq.com',
  DELL: 'dell.com',
  ELF: 'elfbeauty.com',
  EWY: 'ishares.com',
  F: 'ford.com',
  FLNC: 'fluenceenergy.com',
  FUTU: 'futuholdings.com',
  GLW: 'corning.com',
  GME: 'gamestop.com',
  GOOGL: 'google.com',
  INOD: 'innodata.com',
  INTC: 'intel.com',
  INTU: 'intuit.com',
  IONQ: 'ionq.com',
  IREN: 'iren.com',
  LITE: 'lumentum.com',
  LLY: 'lilly.com',
  LULU: 'lululemon.com',
  LUNR: 'intuitivemachines.com',
  MDB: 'mongodb.com',
  META: 'meta.com',
  MRVL: 'marvell.com',
  MSFT: 'microsoft.com',
  MSTR: 'strategy.com',
  MU: 'micron.com',
  MXL: 'maxlinear.com',
  NBIS: 'nebius.com',
  NFLX: 'netflix.com',
  NNE: 'nanonuclearenergy.com',
  NOW: 'servicenow.com',
  NU: 'nubank.com.br',
  NVDA: 'nvidia.com',
  NVTS: 'navitassemi.com',
  ORCL: 'oracle.com',
  P: 'everpure.com',
  PENG: 'penguinsolutions.com',
  PLTR: 'palantir.com',
  POET: 'poet-technologies.com',
  PR: 'permianres.com',
  QBTS: 'dwavesys.com',
  QCOM: 'qualcomm.com',
  QQQ: 'invesco.com',
  QUBT: 'quantumcomputinginc.com',
  RBLX: 'roblox.com',
  RDDT: 'redditinc.com',
  RDW: 'redwirespace.com',
  RGTI: 'rigetti.com',
  RIVN: 'rivian.com',
  RKLB: 'rocketlabusa.com',
  SATS: 'echostar.com',
  SGOV: 'ishares.com',
  SHOP: 'shopify.com',
  SKHY: 'skhynix.com',
  SLV: 'ishares.com',
  SMCI: 'supermicro.com',
  SNDK: 'sandisk.com',
  SOFI: 'sofi.com',
  SOXX: 'ishares.com',
  SPCX: 'spacex.com',
  SPMO: 'invesco.com',
  SPY: 'ssga.com',
  TSEM: 'towersemi.com',
  TSLA: 'tesla.com',
  TSM: 'tsmc.com',
  TTWO: 'take2games.com',
  UMC: 'umc.com',
  UPS: 'ups.com',
  USAR: 'usarareearth.com',
  USO: 'uscf.com',
  WDAY: 'workday.com',
  XLK: 'ssga.com',
  XNDU: 'xanadu.ai',
  XOM: 'exxonmobil.com',
  ZM: 'zoom.com',
  ZS: 'zscaler.com'
};

function shortContract(address: string): string {
  return `${address.slice(0, 8)}…${address.slice(-6)}`;
}

function safeMessage(
  error: unknown,
  text: (english: string, simplifiedChinese: string) => string
): string {
  if (error instanceof ApiClientError) {
    if (error.family === 'unavailable') {
      return text(
        'DINO Intelligence is not configured yet. Add the server API key and try again.',
        'DINO Intelligence 尚未配置。请添加服务器 API 密钥后重试。'
      );
    }
    return text(
      error.message,
      'DINO Intelligence 请求无法完成，请检查输入后重试。'
    );
  }
  return text(
    'DINO Intelligence could not complete this research. Try again shortly.',
    'DINO Intelligence 无法完成此次研究，请稍后重试。'
  );
}

function TokenLogo({ asset }: { asset: RobinhoodStockToken }) {
  const { text } = useI18n();
  const [failed, setFailed] = useState(false);
  const companyDomain = companyDomains[asset.symbol.toUpperCase()];
  const companyLogoUrl = companyDomain
    ? `https://logos.hunter.io/${companyDomain}`
    : asset.logoUrl;
  const [source, setSource] = useState(companyLogoUrl);

  return (
    <span className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-md border border-[var(--dash-border)] bg-white/90">
      {failed ? (
        <span aria-hidden="true" className="text-sm font-bold text-[#0a0a0a]">
          {asset.symbol.slice(0, 1)}
        </span>
      ) : (
        <img
          alt={text(`${asset.symbol} logo`, `${asset.symbol} 标志`)}
          className="h-7 w-7 object-contain"
          decoding="async"
          loading="lazy"
          onError={() => {
            if (source !== asset.logoUrl) {
              setSource(asset.logoUrl);
              return;
            }
            setFailed(true);
          }}
          src={source}
        />
      )}
    </span>
  );
}

function TokenSelector({
  assets,
  selectedId,
  onSelect
}: {
  assets: readonly RobinhoodStockToken[];
  selectedId: string;
  onSelect: (assetId: string) => void;
}) {
  const { locale, text } = useI18n();
  const [query, setQuery] = useState('');
  const filtered = useMemo(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return assets;
    return assets.filter((asset) =>
      `${asset.symbol} ${asset.name} ${asset.contractAddress}`
        .toLowerCase()
        .includes(normalized)
    );
  }, [assets, query]);

  return (
    <section className="border border-[var(--dash-border)] bg-[var(--dash-panel)] p-4 sm:p-5 rounded-lg">
      <div className="mb-4">
        <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#ccff00]">
          {text('Official token directory', '官方代币目录')}
        </p>
        <h2 className="mt-2 text-base font-semibold text-[var(--dash-text)]">
          {text('Select a Stock Token', '选择股票代币')}
        </h2>
      </div>
      <label className="relative block">
        <span className="sr-only">{text('Search tokens', '搜索代币')}</span>
        <Search className="absolute left-3 top-3 h-4 w-4 text-[var(--dash-t2)]" />
        <input
          aria-label={text('Search tokens', '搜索代币')}
          className="h-10 w-full rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] pl-10 pr-3 text-sm text-[var(--dash-text)] outline-none focus:border-[#ccff00]/60"
          onChange={(event) => setQuery(event.target.value)}
          placeholder={text('Search symbol or name', '搜索代码或名称')}
          type="search"
          value={query}
        />
      </label>
      <div className="mt-3 max-h-[380px] space-y-2 overflow-y-auto pr-1">
        {filtered.map((asset) => {
          const selected = asset.assetId === selectedId;
          return (
            <button
              aria-label={text(
                `Select ${asset.symbol}`,
                `选择 ${asset.symbol}`
              )}
              className={`w-full rounded-md border p-3 text-left transition ${
                selected
                  ? 'border-[#ccff00]/65 bg-[#ccff00]/10'
                  : 'border-[var(--dash-border)] bg-[var(--dash-hover)] hover:border-[var(--dash-border-2)]'
              }`}
              key={asset.assetId}
              onClick={() => onSelect(asset.assetId)}
              type="button"
            >
              <span className="flex items-start gap-3">
                <TokenLogo asset={asset} />
                <span className="min-w-0 flex-1">
                  <span className="flex items-start justify-between gap-2">
                    <strong className="block text-sm text-[var(--dash-text)]">
                      {asset.symbol}
                    </strong>
                    <span className="font-mono text-[10px] text-[var(--dash-t2)]">
                      {enumLabel(asset.status, locale)}
                    </span>
                  </span>
                  <span className="mt-1 block truncate text-xs text-[var(--dash-t2)]">
                    {asset.name.replace(' • Robinhood Token', '')}
                  </span>
                  <span className="mt-2 block font-mono text-[10px] text-[var(--dash-t2)]">
                    {shortContract(asset.contractAddress)}
                  </span>
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

export function IntelligencePage() {
  const { locale, text } = useI18n();
  const market = useQuery({
    queryKey: ['intelligence-stock-tokens'],
    queryFn: () => stockTokenClient.list({ limit: 100, status: 'active' })
  });
  const [selectedId, setSelectedId] = useState('');
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<IntelligenceMessage[]>([]);
  const [result, setResult] = useState<IntelligenceResponse | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const firstAsset = market.data?.items[0];
    if (!selectedId && firstAsset) setSelectedId(firstAsset.assetId);
  }, [market.data, selectedId]);

  useEffect(() => {
    setQuestion('');
    setMessages([]);
    setResult(null);
    setError(null);
  }, [locale]);

  const selectedAsset = market.data?.items.find(
    (asset) => asset.assetId === selectedId
  );

  const selectAsset = (assetId: string) => {
    setSelectedId(assetId);
    setMessages([]);
    setResult(null);
    setError(null);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const content = question.trim();
    if (!selectedId || !content || submitting) return;
    const userMessage: IntelligenceMessage = { role: 'user', content };
    const conversation = [...messages.slice(-8), userMessage];
    setQuestion('');
    setSubmitting(true);
    setError(null);
    try {
      const next = await intelligenceClient.analyze({
        assetId: selectedId,
        locale,
        messages: conversation
      });
      setResult(next);
      setMessages([
        ...conversation,
        { role: 'assistant', content: next.answer }
      ]);
    } catch (caught) {
      setError(safeMessage(caught, text));
    } finally {
      setSubmitting(false);
    }
  };

  if (market.isPending) {
    return (
      <div className="flex min-h-[360px] items-center justify-center text-sm text-[var(--dash-t2)]">
        <LoaderCircle className="mr-2 h-4 w-4 animate-spin" />
        {text('Loading official token directory', '正在加载官方代币目录')}
      </div>
    );
  }

  if (market.isError || !market.data) {
    return (
      <div className="border border-red-400/20 bg-red-950/20 p-5 text-sm text-red-200 rounded-lg">
        {text(
          'The official token directory is unavailable. DINO Intelligence is paused until its evidence source returns.',
          '官方代币目录暂不可用。证据数据源恢复前，DINO Intelligence 将暂停服务。'
        )}
      </div>
    );
  }

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-[310px_minmax(0,1fr)]">
      <TokenSelector
        assets={market.data.items}
        onSelect={selectAsset}
        selectedId={selectedId}
      />

      <section className="flex min-h-[620px] min-w-0 flex-col overflow-hidden rounded-lg border border-[var(--dash-border)] bg-[var(--dash-panel)]">
        <div className="border-b border-[var(--dash-border)] p-5 sm:p-6">
          <div className="flex items-start gap-4">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md border border-[#ccff00]/35 bg-[#ccff00]/10 text-[#ccff00]">
              <BrainCircuit className="h-5 w-5" />
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase tracking-[0.22em] text-[#ccff00]">
                {text('Evidence-backed research', '以证据为基础的研究')}
              </p>
              <h2 className="mt-1 text-xl font-semibold text-[var(--dash-text)]">
                DINO Intelligence
              </h2>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-[var(--dash-t2)]">
                {text(
                  'Analyze the selected token and its underlying public company with current, clickable sources.',
                  '使用最新且可点击访问的资料来源，分析所选代币及其对应的上市公司。'
                )}
              </p>
            </div>
          </div>
          {selectedAsset ? (
            <div className="mt-5 grid gap-3 border-t border-[var(--dash-border)] pt-4 sm:grid-cols-3">
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[var(--dash-t2)]">
                  {text('Selected', '已选择')}
                </span>
                <strong className="mt-1 block text-sm text-[var(--dash-text)]">
                  {selectedAsset.symbol}
                </strong>
              </div>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[var(--dash-t2)]">
                  {text('Contract', '合约')}
                </span>
                <span className="mt-1 block font-mono text-xs text-[var(--dash-text)]">
                  {shortContract(selectedAsset.contractAddress)}
                </span>
              </div>
              <div>
                <span className="block text-[10px] uppercase tracking-wider text-[var(--dash-t2)]">
                  {text('Evidence', '证据')}
                </span>
                <span className="mt-1 flex items-center gap-1.5 text-xs text-[var(--dash-text)]">
                  <ShieldCheck className="h-3.5 w-3.5 text-[#ccff00]" />
                  {text('Robinhood official feed', 'Robinhood 官方数据源')}
                </span>
              </div>
            </div>
          ) : null}
        </div>

        <div className="flex-1 p-5 sm:p-6">
          {submitting ? (
            <div
              aria-label={text(
                'DINO Intelligence is thinking',
                'DINO Intelligence 正在分析'
              )}
              className="flex h-full min-h-[250px] flex-col items-center justify-center text-center"
              role="status"
            >
              <LoaderCircle
                aria-hidden="true"
                className="h-9 w-9 animate-spin text-[#ccff00]"
              />
              <p className="mt-4 text-sm font-medium text-[var(--dash-text)]">
                {text(
                  'DINO Intelligence is thinking',
                  'DINO Intelligence 正在分析'
                )}
              </p>
              <p className="mt-2 text-xs text-[var(--dash-t2)]">
                {text(
                  'Reviewing current company and token sources…',
                  '正在查阅最新的公司和代币资料…'
                )}
              </p>
            </div>
          ) : result ? (
            <div aria-live="polite">
              <div className="whitespace-pre-wrap text-sm leading-7 text-[var(--dash-text)]">
                {result.answer}
              </div>
              <div className="mt-7 border-t border-[var(--dash-border)] pt-5">
                <h3 className="text-xs font-semibold uppercase tracking-[0.18em] text-[var(--dash-t2)]">
                  {text('Sources', '资料来源')}
                </h3>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  {result.citations.map((citation) => (
                    <a
                      className="flex items-center justify-between gap-3 rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-3 py-3 text-sm text-[var(--dash-text)] transition hover:border-[#ccff00]/50"
                      href={citation.url}
                      key={citation.url}
                      rel="noreferrer"
                      target="_blank"
                    >
                      <span className="line-clamp-2">{citation.title}</span>
                      <ArrowUpRight className="h-4 w-4 shrink-0 text-[#ccff00]" />
                    </a>
                  ))}
                </div>
              </div>
              <p className="mt-5 text-xs text-[var(--dash-t2)]">
                {result.disclaimer}
              </p>
            </div>
          ) : (
            <div className="flex h-full min-h-[250px] flex-col justify-center">
              <p className="text-sm font-medium text-[var(--dash-text)]">
                {text('Start with a research question', '从一个研究问题开始')}
              </p>
              <div className="mt-4 grid gap-2">
                {suggestedQuestions.map((suggestion) => (
                  <button
                    className="rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 text-left text-sm text-[var(--dash-t2)] transition hover:border-[#ccff00]/45 hover:text-[var(--dash-text)]"
                    key={suggestion.en}
                    onClick={() =>
                      setQuestion(text(suggestion.en, suggestion.zh))
                    }
                    type="button"
                  >
                    {text(suggestion.en, suggestion.zh)}
                  </button>
                ))}
              </div>
              <p className="mt-5 text-xs leading-5 text-[var(--dash-t2)]">
                {text(
                  'DINO Intelligence separates observed facts, interpretation, risks, and unknowns. It does not provide personalized trading instructions.',
                  'DINO Intelligence 会区分观测事实、分析判断、风险和未知因素，不提供个性化交易指令。'
                )}
              </p>
            </div>
          )}
        </div>

        <form
          className="border-t border-[var(--dash-border)] p-4 sm:p-5"
          onSubmit={(event) => void submit(event)}
        >
          {error ? (
            <p className="mb-3 text-sm text-red-300" role="alert">
              {error}
            </p>
          ) : null}
          <div className="flex min-w-0 items-end gap-2">
            <label className="min-w-0 flex-1">
              <span className="sr-only">
                {text('Ask DINO Intelligence', '向 DINO Intelligence 提问')}
              </span>
              <textarea
                aria-label={text(
                  'Ask DINO Intelligence',
                  '向 DINO Intelligence 提问'
                )}
                className="min-h-[84px] w-full resize-none rounded-md border border-[var(--dash-border)] bg-[var(--dash-hover)] px-4 py-3 text-sm leading-6 text-[var(--dash-text)] outline-none placeholder:text-[var(--dash-t2)] focus:border-[#ccff00]/60"
                disabled={submitting}
                maxLength={4000}
                onChange={(event) => setQuestion(event.target.value)}
                placeholder={text(
                  'Ask about fundamentals, recent developments, risks, or token structure…',
                  '询问基本面、近期动态、风险或代币结构…'
                )}
                value={question}
              />
            </label>
            <button
              aria-label={text('Analyze token', '分析代币')}
              className="flex h-[84px] w-14 items-center justify-center rounded-md bg-[#ccff00] text-[#0a0a0a] transition hover:bg-[#d6ff33] disabled:cursor-not-allowed disabled:opacity-50"
              disabled={!selectedId || !question.trim() || submitting}
              type="submit"
            >
              {submitting ? (
                <LoaderCircle className="h-5 w-5 animate-spin" />
              ) : (
                <Send className="h-5 w-5" />
              )}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
