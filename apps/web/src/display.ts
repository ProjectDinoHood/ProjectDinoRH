import type { SourceLabel } from '@project-dino/contracts';
import type { Locale } from './i18n';

const sourceNames: Record<SourceLabel, string> = {
  observed_onchain: 'Observed on-chain',
  declared_by_issuer: 'Declared by issuer',
  attested_by_partner: 'Attested by partner',
  attested_by_recordkeeper: 'Attested by recordkeeper',
  derived_by_project_dino: 'Derived by Project Dino',
  open_finding: 'Open finding',
  resolved_finding: 'Resolved finding'
};

export function sourceName(source: SourceLabel) {
  return sourceNames[source];
}

export function formatDateTime(value: string, locale: Locale = 'en') {
  return new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'UTC',
    timeZoneName: 'short'
  }).format(new Date(value));
}

export function titleCase(value: string) {
  return value
    .replaceAll('_', ' ')
    .replace(/^./, (letter) => letter.toUpperCase());
}

const simplifiedChineseEnums: Readonly<Record<string, string>> = {
  active: '活跃',
  agreed: '一致',
  available: '可用',
  checking: '检查中',
  conflicting: '存在冲突',
  critical: '严重',
  degraded: '降级',
  disabled: '已禁用',
  enabled: '已启用',
  failed: '失败',
  final: '已最终确认',
  healthy: '正常',
  inactive: '非活跃',
  incomplete: '不完整',
  mainnet: '主网',
  matched: '一致',
  mismatched: '不一致',
  not_configured: '未配置',
  orphaned: '已被链重组移除',
  pending: '待处理',
  disputed: '不一致',
  stale: '已过期',
  testnet: '测试网',
  tradable: '可交易',
  unavailable: '不可用',
  unknown: '未知',
  unspecified: '未说明',
  unsupported: '不支持',
  untradable: '不可交易',
  verified: '已验证',
  warning: '警告',
  code: '合约代码',
  document: '文档',
  pause: '暂停状态',
  policy: '策略',
  provider: '提供商',
  role: '权限角色',
  source_conflict: '数据源冲突',
  supply: '供应量'
};

export function enumLabel(value: string, locale: Locale = 'en') {
  return locale === 'zh-CN'
    ? (simplifiedChineseEnums[value] ?? value)
    : titleCase(value);
}
