import { LockKeyhole, Radio, Wallet } from 'lucide-react';
import { useI18n } from './i18n';

export function SettingsDashboardPage() {
  const { text } = useI18n();
  const liveUniswapTrading =
    import.meta.env.VITE_DINO_TRACK_B_MODE === 'uniswap_live';
  const boundaries = [
    {
      Icon: Wallet,
      label: 'Wallet authority',
      labelZh: '钱包权限',
      value: 'User controlled',
      valueZh: '由用户控制',
      detail: 'Project Dino never receives a private key or seed phrase.',
      detailZh: 'Project Dino 永远不会接收私钥或助记词。'
    },
    {
      Icon: Radio,
      label: 'Economic routing',
      labelZh: '交易路由',
      value: liveUniswapTrading ? 'Live routing configured' : 'Synthetic only',
      valueZh: liveUniswapTrading ? '已配置实时路由' : '仅限模拟环境',
      detail: liveUniswapTrading
        ? 'Availability remains subject to current asset, pool, wallet-access, market, and dependency checks.'
        : 'No production economic adapter is active in this build.',
      detailZh: liveUniswapTrading
        ? '可用性仍取决于当前资产、流动性池、钱包访问权限、市场状态和依赖项检查。'
        : '此版本未启用生产环境交易适配器。'
    },
    {
      Icon: LockKeyhole,
      label: 'Transaction requests',
      labelZh: '交易请求',
      value: liveUniswapTrading ? 'Wallet controlled' : 'Test flow only',
      valueZh: liveUniswapTrading ? '由钱包控制' : '仅限测试流程',
      detail: liveUniswapTrading
        ? 'DINO may prepare bounded requests; the user wallet alone reviews, signs, and broadcasts them.'
        : 'This build cannot request a production transaction.',
      detailZh: liveUniswapTrading
        ? 'DINO 可以准备范围明确的请求；只有用户钱包能够审核、签名并广播。'
        : '此版本无法请求生产环境交易。'
    }
  ] as const;
  return (
    <div className="mx-auto max-w-3xl overflow-hidden rounded-xl border border-[var(--dash-border)] bg-[var(--dash-panel)] backdrop-blur-md">
      <div className="border-b border-[var(--dash-border-2)] px-4 py-3">
        <div className="font-mono text-[10px] uppercase tracking-widest text-[var(--dash-t3)]">
          {text('Product boundary', '产品边界')}
        </div>
        <h3 className="mt-1 text-sm font-semibold text-[var(--dash-text)]">
          {text('Safety settings', '安全设置')}
        </h3>
      </div>
      <div className="divide-y divide-[var(--dash-border-2)]">
        {boundaries.map(
          ({ Icon, label, labelZh, value, valueZh, detail, detailZh }) => (
            <section className="px-4 py-3.5" key={label}>
              <div className="flex items-center gap-3">
                <Icon className="h-4 w-4 shrink-0 text-[var(--dash-t3)]" />
                <h2 className="m-0 flex-1 text-[13px] font-medium text-[var(--dash-text)]">
                  {text(label, labelZh)}
                </h2>
                <strong className="font-mono text-[10px] font-medium uppercase tracking-widest text-[var(--dash-text)]">
                  {text(value, valueZh)}
                </strong>
              </div>
              <p className="mb-0 mt-2 text-[12.5px] leading-5 text-[var(--dash-t2)]">
                {text(detail, detailZh)}
              </p>
            </section>
          )
        )}
      </div>
    </div>
  );
}
