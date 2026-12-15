'use client';

import { usePathname } from 'next/navigation';
import { useMemo } from 'react';
import { useBrandScope } from '@gitroom/frontend/components/launches/helpers/use.integration.list';
import { useMenuItem } from '@gitroom/frontend/components/layout/top.menu';
export const Title = () => {
  const path = usePathname();
  const { scope, brands } = useBrandScope();
  const { all: menuItems } = useMenuItem();
  const currentTitle = useMemo(() => {
    return menuItems.find((item) => path.indexOf(item.path) > -1)?.name;
  }, [path]);

  const heading =
    scope !== null && path === '/launches' ? 'Editor' : currentTitle;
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
