import Image from 'next/image';
export const Logo = () => (
  <span className="brand-hub-wordmark">
    <Image src="/brand-hub-logo.svg" width={38} height={38} alt="" />
    Brand Folio
  </span>
);
