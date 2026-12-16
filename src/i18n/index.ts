import type { LanguageCode, ResolvedLanguage } from '../types.js';
import { enMessages, type MessageCatalog, type MessageKey } from './en.js';
import { zhMessages } from './zh.js';

export function detectSystemLanguage(): ResolvedLanguage {
  const candidates = [
    process.env.SPECRULE_LANG,
    process.env.LC_ALL,
    process.env.LC_MESSAGES,
    process.env.LANG
  ].filter((v): v is string => Boolean(v));

  for (const candidate of candidates) {
    if (candidate.toLowerCase().startsWith('zh')) {
      return 'zh-CN';
    }
    if (candidate.toLowerCase().startsWith('en')) {
      return 'en';
    }
  }

  try {
    const intlLocale = Intl.DateTimeFormat().resolvedOptions().locale;
    if (intlLocale.toLowerCase().startsWith('zh')) {
      return 'zh-CN';
    }
  } catch {
    // Fallback to English
  }

  return 'en';
}

export function resolveLanguage(
  configured?: LanguageCode | string,
  override?: string
): ResolvedLanguage {
  const raw = (override ?? configured ?? 'auto').trim().toLowerCase();
  if (raw === 'zh' || raw === 'zh-cn' || raw === 'zh_cn' || raw === 'chinese') {
    return 'zh-CN';
  }
  if (raw === 'en' || raw === 'en-us' || raw === 'english') {
    return 'en';
  }
  return detectSystemLanguage();
}

export function normalizeLanguageCode(input?: string): LanguageCode {
  if (!input) return 'auto';
  const raw = input.trim().toLowerCase();
  if (raw === 'zh' || raw === 'zh-cn' || raw === 'zh_cn' || raw === 'chinese') {
    return 'zh-CN';
  }
  if (raw === 'en' || raw === 'en-us' || raw === 'english') {
    return 'en';
  }
  return 'auto';
}

export function getMessages(lang: ResolvedLanguage): MessageCatalog {
  return lang === 'zh-CN' ? zhMessages : enMessages;
}

export function t(lang: ResolvedLanguage, key: MessageKey): string {
  return getMessages(lang)[key];
}
