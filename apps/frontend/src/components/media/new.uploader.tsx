import React, { useEffectEvent, useLayoutEffect, useMemo } from 'react';
import Uppy, {
  type Body,
  type Meta,
  type UppyEventMap,
  type UploadResult,
} from '@uppy/core';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import {
  getUppyUploadPlugin,
  WaitForMediaProcessing,
} from '@gitroom/react/helpers/uppy.upload';

// Uppy styles
import { useVariables } from '@gitroom/react/helpers/variable.context';
import Compressor from '@uppy/compressor';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import { uniqBy } from 'lodash';

export class CompressionWrapper<M = any, B = any> extends Compressor<any, any> {
  override async prepareUpload(fileIDs: string[]) {
    const { files } = this.uppy.getState();

    // 1) Skip GIFs (and anything missing)
    const filteredIDs = fileIDs.filter((id) => {
      const f = files[id];
      if (!f) return false;

      const type = f.type ?? '';
      const name = (f.name ?? '').toLowerCase();
      const isGif = type === 'image/gif' || name.endsWith('.gif');

      return !isGif;
    });

    // 2) Let @uppy/compressor do its work (convert/resize/etc)
    return super.prepareUpload(filteredIDs);
  }

  // Same limits as the media processor: up to 1080px on the shorter side and
  // 1920px on the longer one. A photo already inside them stays as it is
  override async compress(blob: Blob) {
    const image = await createImageBitmap(blob);
    const { width, height } = image;
    image.close();
    const maxWidth = width > height ? 1920 : 1080;
    const maxHeight = width > height ? 1080 : 1920;

    if (
      width <= maxWidth &&
      height <= maxHeight &&
      blob.size <= this.opts.convertSize
    ) {
      return blob;
    }

    this.setOptions({ maxWidth, maxHeight });
    return super.compress(blob);
  }
}

export function useUppyUploader(props: {
  brandId?: string | null;
  // @ts-ignore
  onUploadSuccess: (result: UploadResult) => void;
  onStart: () => void;
  onEnd: () => void;
  allowedFileTypes: string;
}) {
  const setLocked = useLaunchStore((state) => state.setLocked);
  const toast = useToaster();
  const t = useT();
  const {
    storageProvider,
    backendUrl,
    disableImageCompression,
    transloadit,
    mediaProcessing,
  } = useVariables();
  const { allowedFileTypes, brandId, onUploadSuccess, onStart, onEnd } = props;
  // Inline handlers change while a file uploads. Keep the queue alive and
  // dispatch to the callbacks from the most recent committed render.
  const notifySuccess = useEffectEvent(onUploadSuccess);
  const notifyStart = useEffectEvent(onStart);
  const notifyEnd = useEffectEvent(onEnd);
  const fetch = useFetch();
  const useTransloadit = !mediaProcessing && transloadit.length > 0;
  const uppy = useMemo(() => {
    const uploader = new Uppy({
      id: `media-${brandId || 'unassigned'}`,
      autoProceed: true,
      restrictions: {
        // maxNumberOfFiles: 5,
        // allowedFileTypes: allowedFileTypes.split(','),
        maxFileSize: 1000000000, // Default 1GB, but we'll override with custom validation
      },
    });

    // what the bar says during an upload, Uppy fills in %{…}
    uploader.setOptions({
      locale: {
        strings: {
          compressingImages: t('compressing_images', 'Compressing images...'),
          compressedX: t(
            'saved_by_compressing_images',
            'Saved %{size} by compressing images'
          ),
          uploading: t('uploading', 'Uploading'),
          dataUploadedOfTotal: t(
            'data_uploaded_of_total',
            '%{complete} of %{total}'
          ),
          filesUploadedOfTotal: t(
            'files_uploaded_of_total',
            'Files uploaded: %{complete} of %{smart_count}'
          ),
          xTimeLeft: t('upload_time_left', '%{time} left'),
          complete: t('upload_complete', 'Complete'),
          uploadFailed: t('upload_failed', 'Upload failed'),
          showErrorDetails: t('show_error_details', 'Show error details'),
        },
      },
    });

    // check for valid file types it can be something like this image/*,video/mp4.
    // If it's an image, I need to replace image/* with image/png, image/jpeg, image/jpeg, image/gif (separately)
    uploader.addPreProcessor((fileIDs) => {
      return new Promise<void>((resolve, reject) => {
        const files = uploader.getFiles();
        const allowedTypes = allowedFileTypes
          .split(',')
          .map((type) => type.trim());

        // Expand generic types to specific ones
        const expandedTypes = allowedTypes.flatMap((type) => {
          if (type === 'image/*') {
            return [
              'image/png',
              'image/jpeg',
              'image/jpg',
              'image/gif',
              'image/webp',
            ];
          }
          if (type === 'video/*') {
            return ['video/mp4', 'video/mpeg', 'video/quicktime'];
          }
          // the normalizer turns QuickTime into mp4, nothing else is accepted by the bucket
          if (type === 'video/mp4' && mediaProcessing) {
            return ['video/mp4', 'video/quicktime'];
          }
          if (type === 'video/mp4' && transloadit && transloadit.length > 0) {
            return ['video/mp4', 'video/mpeg', 'video/quicktime'];
          }
          return [type];
        });

        for (const file of files) {
          if (fileIDs.includes(file.id)) {
            const fileType = file.type;

            // Check if file type is allowed
            const isAllowed = expandedTypes.some((allowedType) => {
              if (allowedType.endsWith('/*')) {
                const baseType = allowedType.replace('/*', '/');
                return fileType?.startsWith(baseType);
              }
              return fileType === allowedType;
            });

            if (!isAllowed) {
              const error = new Error(
                t(
                  'file_type_not_allowed',
                  'File type "{{type}}" is not allowed. Allowed types: {{allowed}}',
                  {
                    type: fileType,
                    allowed: allowedFileTypes,
                    interpolation: { escapeValue: false },
                  }
                )
              );
              uploader.log(error.message, 'error');
              uploader.info(error.message, 'error', 5000);
              toast.show(error.message, 'warning');
              uploader.removeFile(file.id);
              return reject(error);
            }
          }
        }

        resolve();
      });
    });

    uploader.addPreProcessor((fileIDs) => {
      return new Promise<void>((resolve, reject) => {
        const files = uploader.getFiles();

        for (const file of files) {
          if (fileIDs.includes(file.id)) {
            const isImage = file.type?.startsWith('image/');
            const isVideo = file.type?.startsWith('video/');

            const maxImageSize = 30 * 1024 * 1024; // 30MB
            const maxVideoSize = 1000 * 1024 * 1024; // 1GB

            if (isImage && file.size > maxImageSize) {
              const error = new Error(
                t(
                  'image_too_large',
                  'Image file is too large. Maximum size allowed is 30MB.'
                )
              );
              uploader.log(error.message, 'error');
              uploader.info(error.message, 'error', 5000);
              toast.show(error.message);
              uploader.removeFile(file.id); // Remove file from queue
              return reject(error);
            }

            if (isVideo && file.size > maxVideoSize) {
              const error = new Error(
                t(
                  'video_too_large',
                  'Video file is too large. Maximum size allowed is 1GB.'
                )
              );
              uploader.log(error.message, 'error');
              uploader.info(error.message, 'error', 5000);
              toast.show(error.message);
              uploader.removeFile(file.id); // Remove file from queue
              return reject(error);
            }
          }
        }

        resolve();
      });
    });

    // The normalizer takes precedence over Transloadit, so both can stay
    // configured and turning the normalizer off falls back to Transloadit
    const { plugin, options } = getUppyUploadPlugin(
      useTransloadit ? 'transloadit' : storageProvider,
      fetch,
      backendUrl,
      transloadit
    );

    uploader.use(plugin, options);
    // installed whenever the record can come back "processing", so the backend
    // decides; it passes files through untouched when the row is already ready
    if (storageProvider === 'cloudflare' && !useTransloadit) {
      uploader.use(WaitForMediaProcessing, {
        fetch,
        processingMessage: t('processing', 'Processing...'),
        fallbackMessage: t(
          'could_not_optimize_file',
          'Could not optimize the file, the original will be used'
        ),
      });
    }
    // the normalizer resizes on the server, shrinking first would only make it upscale a blurry copy
    if (!disableImageCompression && !mediaProcessing) {
      uploader.use(CompressionWrapper, {
        convertTypes: ['image/jpeg', 'image/png', 'image/webp'],
        // Facebook refuses heavier photos
        convertSize: 4000000,
        quality: 0.9,
      });
    }
    uploader.on('upload-success', (file, response) => {
      const current = uploader.getState().files[file.id];
      if (!current) {
        return;
      }
      // @ts-ignore
      uploader.setFileState(file.id, {
        // @ts-ignore
        progress: current.progress,
        // @ts-ignore
        uploadURL: response.body.Location,
        response: response,
        isPaused: false,
      });
    });
    return uploader;
  }, [
    allowedFileTypes,
    backendUrl,
    brandId,
    disableImageCompression,
    fetch,
    mediaProcessing,
    storageProvider,
    t,
    toast,
    transloadit,
    useTransloadit,
  ]);

  useLayoutEffect(() => {
    type Events = UppyEventMap<Meta, Body>;
    // Keep the original file order until the entire batch has finished.
    let fileOrderIndex = 0;

    // Files uploaded from the library and directly in the editor belong to the same brand.
    const completeUpload = async (
      files: Parameters<typeof onUploadSuccess>[0]
    ) => {
      try {
        if (brandId && brandId !== 'unassigned') {
          for (const media of files) {
            const result = await window.fetch('/hub/api/library/assign', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ brandId, mediaId: media.id }),
            });
            if (!result.ok) throw new Error();
          }
        }
        await notifySuccess(files);
      } catch {
        toast.show(
          t(
            'check_uploaded_files',
            'Check the uploaded files in Media before continuing.'
          ),
          'warning'
        );
      } finally {
        setLocked(false);
        fileOrderIndex = 0;
      }
    };

    // Set additional metadata when a file is added
    const added: Events['file-added'] = (file) => {
      setLocked(true);
      uppy.setFileMeta(file.id, {
        useCloudflare: storageProvider === 'cloudflare' ? 'true' : 'false', // Example of adding a custom field
        addedOrder: fileOrderIndex++, // Track original order for sorting after upload
        // Add more fields as needed
      });
    };
    const failed = () => {
      // a single file failing leaves the batch running, 'complete' reports it with the rest
      if (Object.keys(uppy.getState().currentUploads).length) {
        return;
      }
      uppy.cancelAll();
      setLocked(false);
      notifyEnd();
      fileOrderIndex = 0;
    };
    const started = () => notifyStart();
    const completed: Events['complete'] = async (result) => {
      for (const file of [...result.successful, ...(result.failed || [])]) {
        uppy.removeFile(file.id);
      }

      if (result.failed?.length) {
        toast.show(
          t(
            'some_files_failed_to_upload',
            'Some files failed to upload, please try again'
          ),
          'warning'
        );
      }

      notifyEnd();
      // Sort results by original add order to maintain file sequence
      const sortedSuccessful = [...result.successful].sort((a, b) => {
        const orderA = +((a.meta as any)?.addedOrder ?? 0);
        const orderB = +((b.meta as any)?.addedOrder ?? 0);
        return orderA - orderB;
      });

      if (storageProvider === 'local') {
        return completeUpload(sortedSuccessful.map((p) => p.response.body));
      }

      if (useTransloadit) {
        // @ts-ignore
        const allRes = result.transloadit[0].results;
        const toSave = uniqBy<{
          name: string;
          originalName: string;
          order: number;
        }>(
          // @ts-ignore
          Object.values(allRes).flatMap((p: any[]) => {
            return p.flatMap((item) => ({
              name: item.url.split('/').pop(),
              originalName: item.name || '',
              order: +item.user_meta.addedOrder,
            }));
          }),
          (item) => item.name
        );

        const loadAllMedia = (
          await Promise.all(
            toSave.map(async ({ name, originalName, order }) => ({
              file: await (
                await fetch('/media/save-media', {
                  method: 'POST',
                  body: JSON.stringify({
                    name,
                    originalName,
                  }),
                })
              ).json(),
              order,
            }))
          )
        )
          .sort((a, b) => {
            return a.order - b.order;
          })
          .map((p) => p.file);
        return completeUpload(loadAllMedia);
      }
      return completeUpload(sortedSuccessful.map((p) => p.response.body.saved));
    };

    uppy.on('file-added', added);
    uppy.on('error', failed);
    uppy.on('upload-start', started);
    uppy.on('complete', completed);
    return () => {
      uppy.off('file-added', added);
      uppy.off('error', failed);
      uppy.off('upload-start', started);
      uppy.off('complete', completed);
    };
  }, [
    brandId,
    fetch,
    setLocked,
    storageProvider,
    t,
    toast,
    uppy,
    useTransloadit,
  ]);

  return uppy;
}
