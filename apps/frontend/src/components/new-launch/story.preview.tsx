import SafeImage from '@gitroom/react/helpers/safe.image';
import { useIntegration } from '@gitroom/frontend/components/launches/helpers/use.integration';
import { useMediaDirectory } from '@gitroom/react/helpers/use.media.directory';
import { FC } from 'react';
import { VideoOrImage } from '@gitroom/react/helpers/video.or.image';
import { SliderComponent } from '@gitroom/frontend/components/third-parties/slider.component';
import { useT } from '@gitroom/react/translation/get.transation.service.client';

export const StoryPreview: FC = () => {
  const t = useT();
  const { value: topValue, integration } = useIntegration();
  const mediaDir = useMediaDirectory();
  const images = topValue?.[0]?.image || [];

  return (
    <div className="flex flex-col gap-[10px] py-[15px] w-full max-w-[330px] mx-auto">
      <div className="relative w-full aspect-[9/16] bg-black rounded-[12px] overflow-hidden">
        {!!images.length && (
          <SliderComponent
            key={images.length}
            className="w-full h-full"
            list={images.map((image, index) => (
              <a
                key={`image_${index}`}
                className="block w-full h-full"
                href={mediaDir.set(image.path)}
                target="_blank"
              >
                <VideoOrImage
                  autoplay={true}
                  isContain={true}
                  src={mediaDir.set(image.path)}
                />
              </a>
            ))}
          />
        )}
        <div className="absolute top-0 start-0 w-full p-[12px] flex gap-[8px] items-center bg-gradient-to-b from-black/60 to-transparent pointer-events-none">
          <SafeImage
            width={32}
            height={32}
            src={integration?.picture || '/no-picture.jpg'}
            alt="social"
            className="rounded-full w-[32px] h-[32px]"
          />
          <div className="text-[14px] font-[600] text-white">
            {integration?.name}
          </div>
        </div>
      </div>
      <div className="text-[12px] text-textColor">
        {images.length
          ? t(
              'story_text_not_published',
              'Stories publish only the photo or the video: the text of the post is not shown.'
            )
          : t(
              'story_needs_media',
              'Add a photo or a video to see the story.'
            )}
      </div>
    </div>
  );
};
