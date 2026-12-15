'use client';

import React, { useEffect, useRef } from 'react';
import Script from 'next/script';
import { usePathname } from 'next/navigation';

// The same custom element renders in /hub/ and the full Next.js editors.
export function BrandNavigation({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLElement>(null);
  const path = usePathname();
  const current = path.startsWith('/launches')
    ? 'calendar'
    : path.startsWith('/media')
    ? 'media'
    : path.startsWith('/analytics')
    ? 'analytics'
    : 'settings';
  useEffect(() => {
    const nav = ref.current;
    nav?.addEventListener('dismiss', onClose);
    return () => nav?.removeEventListener('dismiss', onClose);
  }, [onClose]);
  return (
    <>
      <Script src="/hub/static/sidebar.js" strategy="afterInteractive" />
      {React.createElement('brand-navigation', { ref, current })}
    </>
  );
}
