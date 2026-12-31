'use client';

import { usePathname } from 'next/navigation';
import { useMemo } from 'react';
import { useBrandScope } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useMenuItem } from '@gitroom/frontend/components/layout/top.menu';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
export const Title = () => {
  const t = useT();
  const path = usePathname();
  const { brands } = useBrandScope();
  const { all: menuItems } = useMenuItem();
  const currentTitle = useMemo(() => {
    return menuItems.find((item) => path.indexOf(item.path) > -1)?.name;
  }, [path]);

  const heading =
    path === '/connect'
      ? t('connect_social_account', 'Connect a social account')
      : currentTitle;
  const label =
    brands &&
    (brands.length > 2
      ? brands.length + ' brand'
      : brands.map((b) => b.data.name).join(' · '));
  return (
    <h1 className="truncate">
      {heading}
      {label && ' · ' + label}
    </h1>
  );
};
