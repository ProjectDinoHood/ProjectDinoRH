import { Languages } from 'lucide-react';
import { useI18n } from '../../i18n';
import { cn } from '../../lib/utils';

interface LanguageToggleProps {
  className?: string;
  compact?: boolean;
  inverted?: boolean;
}

export function LanguageToggle({
  className,
  compact = false,
  inverted = false
}: LanguageToggleProps) {
  const { locale, setLocale, text } = useI18n();
  const nextLocale = locale === 'en' ? 'zh-CN' : 'en';
  const nextLabel = locale === 'en' ? '中文' : 'EN';

  return (
    <button
      type="button"
      className={cn(
        'inline-flex shrink-0 items-center justify-center gap-1.5 rounded-full border font-bold tracking-[0.08em] transition hover:brightness-110',
        compact ? 'h-9 min-w-9 px-2 text-[10px]' : 'h-10 px-3 text-[11px]',
        inverted
          ? 'border-white/20 bg-black/20 text-white'
          : 'border-current/20 bg-white/10',
        className
      )}
      aria-label={text(
        'Switch site language to Simplified Chinese',
        '将网站语言切换为英语'
      )}
      onClick={() => setLocale(nextLocale)}
      title={text('Switch to Simplified Chinese', '切换至英语')}
    >
      <Languages aria-hidden className="h-3.5 w-3.5" />
      <span lang={nextLocale}>{nextLabel}</span>
    </button>
  );
}
