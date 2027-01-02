'use client';
import { FC, ReactNode, useEffect, useState } from 'react';
import { useTranslationSettings } from '@gitroom/react/translation/get.transation.service.client';
import { useVariables } from '@gitroom/react/helpers/variable.context';
import dayjs from 'dayjs';
import 'dayjs/locale/ar';
import 'dayjs/locale/de';
import 'dayjs/locale/es';
import 'dayjs/locale/fr';
import 'dayjs/locale/he';
import 'dayjs/locale/it';
import 'dayjs/locale/ja';
import 'dayjs/locale/ko';
import 'dayjs/locale/pt';
import 'dayjs/locale/ru';
import 'dayjs/locale/tr';
import 'dayjs/locale/vi';
import 'dayjs/locale/zh';

export const HtmlComponent: FC = () => {
  const settings = useTranslationSettings();
  const { language } = useVariables();
  const [dir, setDir] = useState(settings.dir(language));

  useEffect(() => {
    dayjs.locale(language);
    const updateLanguage = (lng: string) => {
      dayjs.locale(lng);
      setDir(settings.dir(lng));
      document.querySelector('html')?.setAttribute('lang', lng);
    };
    settings.on('languageChanged', updateLanguage);
    return () => {
      settings.off('languageChanged', updateLanguage);
    };
  }, [language, settings]);

  useEffect(() => {
    const htmlElement = document.querySelector('html');
    if (htmlElement) {
      htmlElement.setAttribute('dir', dir);
    }
  }, [dir]);

  return null;
};
