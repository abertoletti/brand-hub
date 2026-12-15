import { LayoutComponent } from '@gitroom/frontend/components/new-layout/layout.component';

export default async function Layout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <LayoutComponent brandWorkspace={!!process.env.BRAND_HUB_MODULE}>
      {children}
    </LayoutComponent>
  );
}
