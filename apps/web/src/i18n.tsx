import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode
} from 'react';

export type Locale = 'en' | 'zh-CN';

const STORAGE_KEY = 'projectdino:locale';
const pageMetadata = {
  en: {
    title: 'DINO - Non-Custodial Stock Token Router',
    description:
      'Connect a wallet, inspect approved Robinhood Stock Token contracts, compare approved DEX venues, and review bounded transactions without giving DINO custody.'
  },
  'zh-CN': {
    title: 'DINO - 非托管股票代币路由器',
    description:
      '连接钱包，查看 DINO 允许列表中的 Robinhood 股票代币合约，比较已配置允许的 DEX 交易场所，并在不将资产交由 DINO 托管的情况下审核范围明确的交易请求。'
  }
} as const;

interface I18nContextValue {
  locale: Locale;
  setLocale: (locale: Locale) => void;
  toggleLocale: () => void;
  text: (english: string, simplifiedChinese: string) => string;
  number: (
    value: number | bigint,
    options?: Intl.NumberFormatOptions
  ) => string;
  date: (
    value: Date | number | string,
    options?: Intl.DateTimeFormatOptions
  ) => string;
}

const englishFallback: I18nContextValue = {
  locale: 'en',
  setLocale: () => undefined,
  toggleLocale: () => undefined,
  text: (english) => english,
  number: (value, options) =>
    new Intl.NumberFormat('en', options).format(value),
  date: (value, options) =>
    new Intl.DateTimeFormat('en', options).format(
      value instanceof Date ? value : new Date(value)
    )
};

const I18nContext = createContext<I18nContextValue>(englishFallback);

function readSavedLocale(): Locale {
  try {
    return localStorage.getItem(STORAGE_KEY) === 'zh-CN' ? 'zh-CN' : 'en';
  } catch {
    return 'en';
  }
}

export function I18nProvider({ children }: { children: ReactNode }) {
  const [locale, setLocale] = useState<Locale>(readSavedLocale);

  useEffect(() => {
    document.documentElement.lang = locale;
    const metadata = pageMetadata[locale];
    document.title = metadata.title;
    for (const selector of [
      'meta[name="description"]',
      'meta[property="og:title"]',
      'meta[name="twitter:title"]',
      'meta[property="og:description"]',
      'meta[name="twitter:description"]'
    ]) {
      const meta = document.head.querySelector<HTMLMetaElement>(selector);
      if (!meta) continue;
      meta.content = selector.includes('title')
        ? metadata.title
        : metadata.description;
    }
    try {
      localStorage.setItem(STORAGE_KEY, locale);
    } catch {
      // Storage can be unavailable in private browsing. The session still works.
    }
  }, [locale]);

  const toggleLocale = useCallback(() => {
    setLocale((current) => (current === 'en' ? 'zh-CN' : 'en'));
  }, []);

  const text = useCallback(
    (english: string, simplifiedChinese: string) =>
      locale === 'zh-CN' ? simplifiedChinese : english,
    [locale]
  );

  const number = useCallback(
    (value: number | bigint, options?: Intl.NumberFormatOptions) =>
      new Intl.NumberFormat(locale, options).format(value),
    [locale]
  );

  const date = useCallback(
    (value: Date | number | string, options?: Intl.DateTimeFormatOptions) => {
      const parsed = value instanceof Date ? value : new Date(value);
      return new Intl.DateTimeFormat(locale, options).format(parsed);
    },
    [locale]
  );

  const value = useMemo<I18nContextValue>(
    () => ({ locale, setLocale, toggleLocale, text, number, date }),
    [date, locale, number, text, toggleLocale]
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  return useContext(I18nContext);
}
