import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en from './locales/en.json';
import fr from './locales/fr.json';
import rw from './locales/rw.json';

// Kinyarwanda and French are ready to be filled in. A language is offered as soon as its file has text;
// anything missing falls back to English.
const files = { rw, en, fr };
const names: Record<string, string> = { rw: 'Ikinyarwanda', en: 'English', fr: 'Français' };
export const languages = Object.entries(files)
  .filter(([, text]) => Object.keys(text).length > 0)
  .map(([code]) => ({ code, name: names[code]! }));

void i18n.use(initReactI18next).init({
  resources: Object.fromEntries(Object.entries(files).map(([code, translation]) => [code, { translation }])),
  lng: localStorage.getItem('pf.lang') ?? 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});
const applyLang = (lng: string) => {
  document.documentElement.lang = lng;
  localStorage.setItem('pf.lang', lng);
};
applyLang(i18n.language);
i18n.on('languageChanged', applyLang);

export default i18n;
