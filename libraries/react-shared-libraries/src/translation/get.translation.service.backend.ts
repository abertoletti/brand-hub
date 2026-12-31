import { cookies } from 'next/headers';
import i18next from './i18next';
import { cookieName, defaultNS, fallbackLng, languages } from './i18n.config';

// The saved choice of this visitor, or the language of the installation
export async function getLanguage() {
  const saved = (await cookies()).get(cookieName)?.value;
  // useT waits for its language to load, and one we do not have never would
  if (saved && languages.includes(saved)) {
    return saved;
  }
  return process.env.BRAND_HUB_MODULE ? 'it' : fallbackLng;
}

export async function getT(ns: string = defaultNS, options?: any) {
  const lng = await getLanguage();
  if (!i18next.hasLoadedNamespace(ns, { lng })) {
    await i18next.loadNamespaces(ns);
  }
  return i18next.getFixedT(lng, ns, options?.keyPrefix);
}

// The title of the browser tab, in the language of the page
export async function getTitle(key: string, title: string) {
  const t = await getT();
  return { title: `${t(key, title)} · Brand Folio` };
}
