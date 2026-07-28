import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LanguageToggle } from './components/shared/LanguageToggle';
import { I18nProvider, useI18n } from './i18n';

function Probe() {
  const { locale, text } = useI18n();
  return (
    <p data-testid="probe">
      {locale}:{text('Overview', '概览')}
    </p>
  );
}

let storage: Record<string, string>;

beforeEach(() => {
  storage = {};
  vi.stubGlobal('localStorage', {
    clear: () => {
      storage = {};
    },
    getItem: (key: string) => storage[key] ?? null,
    removeItem: (key: string) => {
      delete storage[key];
    },
    setItem: (key: string, value: string) => {
      storage[key] = value;
    }
  });
});

afterEach(() => {
  cleanup();
  localStorage.clear();
  document.documentElement.lang = 'en';
  document.title = 'DINO - Non-Custodial Stock Token Router';
  vi.unstubAllGlobals();
});

describe('site language', () => {
  it('defaults to English and switches to persistent Simplified Chinese', () => {
    render(
      <I18nProvider>
        <LanguageToggle />
        <Probe />
      </I18nProvider>
    );

    expect(screen.getByTestId('probe')).toHaveTextContent('en:Overview');
    fireEvent.click(
      screen.getByRole('button', {
        name: 'Switch site language to Simplified Chinese'
      })
    );
    expect(screen.getByTestId('probe')).toHaveTextContent('zh-CN:概览');
    expect(document.documentElement).toHaveAttribute('lang', 'zh-CN');
    expect(document.title).toBe('DINO - 非托管股票代币路由器');
    expect(localStorage.getItem('projectdino:locale')).toBe('zh-CN');
  });

  it('restores the saved language without using browser-language detection', () => {
    localStorage.setItem('projectdino:locale', 'zh-CN');
    render(
      <I18nProvider>
        <Probe />
      </I18nProvider>
    );

    expect(screen.getByTestId('probe')).toHaveTextContent('zh-CN:概览');
  });
});
