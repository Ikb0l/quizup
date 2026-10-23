import i18n, { type BackendModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import bundled from 'virtual:quizup-locale/bootstrap';
import localeUrls from 'virtual:quizup-locale/urls';
import { preloadable } from '../preload';
const { bootstrap, fallbacks } = bundled as { bootstrap: Record<'en' | 'uz', Record<string, unknown>>; fallbacks: Record<'en' | 'uz', Record<string, unknown>> };
const loadedLanguages = new Set<string>();

const loadDictionary = (language: 'en' | 'uz') => preloadable(async () => {
  const response = await fetch(localeUrls[language] as string);
  if (!response.ok) throw new Error('Language download failed');
  const resource: unknown = await response.json();
  if (!resource || typeof resource !== 'object' || Array.isArray(resource)) throw new Error('Invalid language dictionary');
  return resource as Record<string, unknown>;
});
const loaders = { en: loadDictionary('en'), uz: loadDictionary('uz') };
const backend: BackendModule = {
  type: 'backend',
  init() {},
  read(language, _namespace, callback) {
    if (language !== 'en' && language !== 'uz') { callback(new Error('Unsupported language'), false); return; }
    loaders[language].load().then(resource => { loadedLanguages.add(language); callback(null, resource); }, error => callback(error, false));
  },
};

export const SUPPORTED_LANGUAGES = [
  { code: 'en', name: 'English', nativeName: 'English' },
  { code: 'uz', name: 'Uzbek', nativeName: "O'zbek" },
] as const;

export type LanguageCode = (typeof SUPPORTED_LANGUAGES)[number]['code'];

function isSupportedLanguage(value: unknown): value is LanguageCode {
  if (typeof value !== 'string') return false;
  for (let i = 0; i < SUPPORTED_LANGUAGES.length; i += 1) {
    if (SUPPORTED_LANGUAGES[i].code === value) return true;
  }
  return false;
}

// Get saved language, otherwise default to Uzbek
const getSavedLanguage = (): LanguageCode => {
  try {
    const saved = localStorage.getItem('beneficial-knowledge-settings');
    if (saved) {
      const settings = JSON.parse(saved);
      const savedLanguage = settings.state?.settings?.language;
      if (isSupportedLanguage(savedLanguage)) {
        return savedLanguage;
      }
    }
  } catch {
    // Ignore parsing errors
  }
  return 'uz';
};

const savedLanguage = getSavedLanguage();
const syncDocumentLanguage = (language: string) => {
  if (typeof document !== 'undefined') document.documentElement.lang = language;
};
syncDocumentLanguage(savedLanguage);
i18n.on('languageChanged', syncDocumentLanguage);

export const i18nReady = i18n
  .use(backend)
  .use(initReactI18next)
  .init({
    resources: {
      en: { bootstrap: bootstrap.en, ...(savedLanguage === 'uz' ? { translation: fallbacks.en } : {}) },
      uz: { bootstrap: bootstrap.uz, ...(savedLanguage === 'en' ? { translation: fallbacks.uz } : {}) },
    },
    partialBundledLanguages: true,
    ns: ['translation'],
    defaultNS: 'translation',
    lng: savedLanguage,
    supportedLngs: ['en', 'uz'],
    // Tiny bundled fallback subsets keep plural/base lookup identical without loading both dictionaries.
    fallbackLng: ['uz', 'en'],
    interpolation: { escapeValue: false },
    react: { useSuspense: true },
  });

/** Retry through our fetch cache: i18next marks a failed backend entry as terminal. */
export async function ensureLanguage(lang: LanguageCode = savedLanguage) {
  await i18nReady;
  if (!loadedLanguages.has(lang)) {
    const resource = await loaders[lang].load();
    i18n.addResourceBundle(lang, 'translation', resource, true, true);
    loadedLanguages.add(lang);
  }
}

let languageRequest = 0;
export const changeLanguage = async (lang: LanguageCode) => {
  const request = ++languageRequest;
  try {
    await ensureLanguage(lang);
    if (request === languageRequest) await i18n.changeLanguage(lang);
  } catch {
    // Keep the current translated screen usable; a later selection retries the download.
  }
};

export default i18n;
