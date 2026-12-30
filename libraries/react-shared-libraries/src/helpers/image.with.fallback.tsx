import { FC, useState } from 'react';
import SafeImage from './safe.image';
interface ImageSrc {
  src: string;
  fallbackSrc: string;
  width: number;
  height: number;
  [key: string]: any;
}
const ImageWithFallback: FC<ImageSrc> = (props) => {
  const { src, fallbackSrc, ...rest } = props;
  const [failedSrc, setFailedSrc] = useState<string>();
  const imgSrc = failedSrc === src ? fallbackSrc : src;
  return (
    <SafeImage
      alt=""
      {...rest}
      src={imgSrc}
      onError={() => {
        setFailedSrc(src);
      }}
    />
  );
};
export default ImageWithFallback;
