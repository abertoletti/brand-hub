'use client';
import { FC, ReactNode, useEffect, useState } from 'react';
import { useTranslationSettings } from '@gitroom/react/translation/get.transation.service.client';
import { useVariables } from '@gitroom/react/helpers/variable.context';

export const HtmlComponent: FC = () => {
  const settings = useTranslationSettings();
  const { language } = useVariables();
  const [dir, setDir] = useState(settings.dir());

  useEffect(() => {
    const updateDirection = () => setDir(settings.dir());
    settings.on('languageChanged', updateDirection);
    return () => {
      settings.off('languageChanged', updateDirection);
    };
  }, [settings]);

  useEffect(() => {
    // Without a saved choice the browser falls back to English, while the
    // server already knows the language of this installation.
    if (language && settings.language !== language) {
      settings.changeLanguage(language);
    }
  }, [language, settings]);

  useEffect(() => {
    const htmlElement = document.querySelector('html');
    if (htmlElement) {
      htmlElement.setAttribute('dir', dir);
    }
  }, [dir]);

  return null;
};
