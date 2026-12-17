import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import rw from './locales/rw.json';

const files = { rw, en, fr };
export type Language = keyof typeof files;
export const languages: { code: Language; name: string }[] = [
  { code: 'rw', name: 'Ikinyarwanda' },
  { code: 'en', name: 'English' },
  { code: 'fr', name: 'Français' },
];
export const asLanguage = (code: string | null | undefined) => languages.find((l) => l.code === code)?.code;

// The device has its own language, for the screens before anybody signs in. Each person has theirs: see
// data/language.ts. Until one is chosen here, the device follows the browser.
const KEY = 'pf.lang';
export const deviceLanguage = (): Language =>
  asLanguage(localStorage.getItem(KEY)) ?? navigator.languages.map((l) => asLanguage(l.slice(0, 2))).find(Boolean) ?? 'en';
export const setDeviceLanguage = (language: Language) => localStorage.setItem(KEY, language);

const applyLang = (lng: string) => { document.documentElement.lang = lng; };
i18n.on('languageChanged', applyLang);
void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(Object.entries(files).map(([code, translation]) => [code, { translation }])),
  lng: deviceLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});
applyLang(i18n.language);

export default i18n;
