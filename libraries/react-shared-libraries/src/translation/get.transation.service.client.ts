'use client';

import i18next from './i18next';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { UseTranslationOptions } from 'react-i18next/index';
import { useVariables } from '@gitroom/react/helpers/variable.context';

export function useT(ns?: string, options?: UseTranslationOptions<any>) {
  const { language } = useVariables();
  // On the server one instance answers every visitor, so each page names its own
  const { t } = useTranslation(
    ns,
    typeof window === 'undefined' && language
      ? { lng: language, ...options }
      : options
  );
  return t;
}

export function useTranslationSettings() {
  const [savedI18next, setSavedI18next] = useState(i18next);

  return savedI18next;
}
