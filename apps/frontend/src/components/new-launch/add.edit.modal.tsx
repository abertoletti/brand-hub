'use client';
import 'reflect-metadata';
import { useLaunchStore } from '@gitroom/frontend/components/new-launch/store';
import dayjs from 'dayjs';
import { FC, useEffect, useEffectEvent } from 'react';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { ManageModal } from '@gitroom/frontend/components/new-launch/manage.modal';
import { Integrations } from '@gitroom/frontend/components/launches/calendar.context';
import { useExistingData } from '@gitroom/frontend/components/launches/helpers/use.existing.data';
import {
  fromUtc,
  newDayjs,
} from '@gitroom/frontend/components/layout/set.timezone';
import { useModals } from '@gitroom/frontend/components/layout/new-modal';
import { useToaster } from '@gitroom/react/toaster/toaster';
import { useT } from '@gitroom/react/translation/get.transation.service.client';
import { Post } from '@prisma/client';

export interface AddEditModalProps {
  dummy?: boolean;
  composer?: import('./brand-composer').ComposerSession;
  date: dayjs.Dayjs;
  integrations: Integrations[];
  allIntegrations?: Integrations[];
  selectedChannels?: string[];
  set?: any;
  focusedChannel?: string;
  addEditSets?: (data: any) => void;
  reopenModal: () => void;
  mutate: () => void;
  padding?: string;
  customClose?: () => void;
  // posts to start from, one per channel. The result is always a new post
  copy?: NonNullable<ReturnType<typeof useExistingData>['siblings']>;
  onlyValues?: Array<{
    content: string;
    id?: string;
    image?: Array<{
      id: string;
      path: string;
    }>;
  }>;
}

// an existing post, as the values of the editor
const postValues = (posts: Post[]) =>
  posts.map((post) => ({
    delay: post.delay,
    content: /<p[\s>]/i.test(post.content)
      ? post.content
      : post.content
          .split('\n')
          .map((line: string) => `<p>${line}</p>`)
          .join(''),
    id: post.id,
    // @ts-ignore
    media: post.image as any[],
  }));

// the same values for a new post, that must not write on the original
const copyValues = (posts: Post[]) =>
  postValues(posts).map((value) => ({ ...value, id: makeId(10) }));

const sameValues = (a: Post[], b: Post[]) => {
  const [one, two] = [a, b].map((posts) =>
    JSON.stringify(
      postValues(posts).map(({ content, delay, media }) => [
        content,
        delay,
        media?.map((m) => [m.path, m.thumbnail, m.thumbnailTimestamp, m.alt]),
      ])
    )
  );
  return one === two;
};

export const AddEditModal: FC<AddEditModalProps> = (props) => {
  const existingData = useExistingData();
  const modal = useModals();
  const toaster = useToaster();
  const t = useT();
  const ready = useLaunchStore(
    (state) => state.global.length > 0 || state.internal.length > 0
  );

  // The channels and initial text belong to one editing session. Replaying a
  // nested effect must never toggle channels or overwrite an in-progress edit.
  const initializeDraft = useEffectEvent(() => {
    const integrations = props.allIntegrations || [];
    if (!integrations.length) return;
    const {
      setDummy,
      setDate,
      setAllIntegrations,
      setIsCreateSet,
      addOrRemoveSelectedIntegration,
      addGlobalValue,
      addInternalValue,
      setRepeater,
      setCurrent,
      setTags,
      setEditor,
      setChannelDate,
    } = useLaunchStore.getState();
    setDummy(!!props.dummy);
    setDate(props.date || newDayjs());
    setAllIntegrations(integrations);
    setIsCreateSet(!!props.addEditSets);

    if (props?.set?.posts?.length) {
      for (const post of props?.set?.posts) {
        if (post.integration) {
          const integration = integrations.find(
            (i) => i.id === post.integration.id
          );
          if (integration) {
            addOrRemoveSelectedIntegration(integration, post.settings);
          }
        }
      }
    }

    if (existingData.integration) {
      const integration = integrations.find(
        (i) => i.id === existingData.integration
      );
      if (!integration) {
        toaster.show(
          t(
            'we_are_experiencing_some_difficulty_try_to_refresh_the_page',
            'We are experiencing some difficulty, try to refresh the page'
          ),
          'warning'
        );
        modal.closeAll();
        return;
      }
      addOrRemoveSelectedIntegration(integration, existingData.settings);

      // the other channels the post was created with
      for (const sibling of existingData.siblings || []) {
        const siblingIntegration = integrations.find(
          (i) => i.id === sibling.integration
        );
        if (siblingIntegration) {
          addOrRemoveSelectedIntegration(siblingIntegration, sibling.settings);
        }
      }
    }

    for (const post of props.copy || []) {
      addOrRemoveSelectedIntegration(
        integrations.find((i) => i.id === post.integration)!,
        post.settings
      );
    }

    if (props?.selectedChannels?.length) {
      for (const channel of props.selectedChannels) {
        const integration = integrations.find((i) => i.id === channel);
        if (integration) {
          addOrRemoveSelectedIntegration(integration, {});
        }
      }
    }

    const { selectedIntegrations } = useLaunchStore.getState();
    if (
      (existingData.integration || props.copy?.length) &&
      !selectedIntegrations.length
    ) {
      return;
    }

    if (existingData.integration) {
      if (existingData?.posts?.[0]?.intervalInDays) {
        setRepeater(existingData.posts[0].intervalInDays);
      }
      setTags(
        // @ts-ignore
        existingData?.posts?.[0]?.tags?.map((p: any) => ({
          label: p.tag.name,
          value: p.tag.name,
        })) || []
      );

      addInternalValue(
        0,
        existingData.integration,
        postValues(existingData.posts)
      );

      // the other channels the post was created with, each with its own
      // content and date
      for (const sibling of existingData.siblings || []) {
        if (
          selectedIntegrations.some(
            (p) => p.integration.id === sibling.integration
          )
        ) {
          addInternalValue(0, sibling.integration, postValues(sibling.posts));
          setChannelDate(
            sibling.integration,
            fromUtc(sibling.posts[0].publishDate)
          );
        }
      }
      setCurrent(existingData.integration);
    } else {
      setEditor('normal');
    }

    // a channel keeps its own text only where it differs from the first one
    for (const post of props.copy?.slice(1) || []) {
      if (!sameValues(post.posts, props.copy![0].posts)) {
        addInternalValue(0, post.integration, copyValues(post.posts));
      }
    }

    if (props.focusedChannel) {
      setCurrent(props.focusedChannel);
    }

    addGlobalValue(
      0,
      props.copy?.length
        ? copyValues(props.copy[0].posts)
        : props.onlyValues?.length
          ? props.onlyValues.map((p) => ({
              content: /<p[\s>]/i.test(p.content)
                ? p.content
                : p.content
                    .split('\n')
                    .map((line: string) => `<p>${line}</p>`)
                    .join(''),
              id: makeId(10),
              media: p.image || [],
            }))
          : props.set?.posts?.length
            ? props.set.posts[0].value.map((p: any) => ({
                id: makeId(10),
                content: /<p[\s>]/i.test(p.content)
                  ? p.content
                  : p.content
                      .split('\n')
                      .map((line: string) => `<p>${line}</p>`)
                      .join(''),
                // @ts-ignore
                media: p.media,
              }))
            : [
                {
                  content: '',
                  id: makeId(10),
                  media: [],
                },
              ]
    );
  });

  useEffect(() => {
    initializeDraft();
    document.body.classList.add('hideChatbase');
    return () => {
      document.body.classList.remove('hideChatbase');
      useLaunchStore.getState().reset();
    };
  }, []);

  if (!ready) return null;
  return (
    <>
      <style>{`#support-discord {display: none !important;}`}</style>
      <ManageModal {...props} />
    </>
  );
};
