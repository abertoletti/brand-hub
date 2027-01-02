import Image, { type ImageProps } from 'next/image';

// Private assets need the browser's session. Signed provider URLs and local
// blob previews must also go straight to the browser, without a proxy.
export default function SafeImage({ src, alt, ...props }: ImageProps) {
  if (!src) return null;
  return <Image {...props} src={src} alt={alt} unoptimized />;
}
