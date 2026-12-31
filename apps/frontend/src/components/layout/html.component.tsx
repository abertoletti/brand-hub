'use client';
import { FC, ReactNode, useEffect, useState } from 'react';
import { useTranslationSettings } from '@gitroom/react/translation/get.transation.service.client';
import { useVariables } from '@gitroom/react/helpers/variable.context';

export const HtmlComponent: FC = () => {
  const settings = useTranslationSettings();
  const { language } = useVariables();
  const [dir, setDir] = useState(settings.dir(language));

  useEffect(() => {
    settings.on('languageChanged', (lng) => {
      setDir(settings.dir(lng));
      document.querySelector('html')?.setAttribute('lang', lng);
    });
  }, []);

  useEffect(() => {
    const htmlElement = document.querySelector('html');
    if (htmlElement) {
      htmlElement.setAttribute('dir', dir);
    }
  }, [dir]);

  return null;
};
