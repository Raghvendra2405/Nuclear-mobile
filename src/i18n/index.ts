// Standalone i18n init — English only (this project isn't pulling in the
// full @nuclearplayer/i18n package's other locales). Screens import
// `useTranslation` directly from 'react-i18next'.
import { createInstance } from 'i18next';
import { initReactI18next } from 'react-i18next';

import en_US from './locales/en_US.json';

export const resources = { en_US } as const;

const i18n = createInstance();
i18n.use(initReactI18next).init({
  resources,
  lng: 'en_US',
  fallbackLng: 'en_US',
  defaultNS: 'common',
  ns: ['common', 'navigation', 'search', 'artist', 'settings', 'dashboard', 'streaming'],
  interpolation: { escapeValue: false },
  react: { useSuspense: true },
});

export default i18n;
