'use client';

import 'reflect-metadata';
import Image from 'next/image';
import dayjs from 'dayjs';
import 'dayjs/locale/it';

import { useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import useSWR from 'swr';
import { useTranslationSettings } from '@gitroom/react/translation/get.transation.service.client';
import { useFetch } from '@gitroom/helpers/utils/custom.fetch';
import { fromUtc, newDayjs } from '../layout/set.timezone';
import {
  ExistingDataContextProvider,
  useExistingData,
} from '../launches/helpers/use.existing.data';
import type { Integrations } from '../launches/calendar.context';
import { DNDProvider } from '../launches/helpers/dnd.provider';
import { Providers } from './providers/show.all.providers';
import { AddEditModal } from './add.edit.modal';
import { useLaunchStore } from './store';

type Draft = {
  id: string;
  version: number;
  title: string;
  content: string;
  media?: { id: string; path: string }[];
  overrides: Record<
    string,
    { content: string; youtubeTitle: string; postType?: string }
  >;
};
type Source = {
  brand: { id: string; name: string; logoId: string; color: string };
  draft?: Draft;
  post?: { id: string; group: string; integrationId: string };
  channelIds: string[];
  disabledChannelIds: string[];
};
type Existing = ReturnType<typeof useExistingData>;
type Saved = { postId: string; integration: string };
export type ComposerSession = {
  source: Source;
  disabledChannels: Integrations[];
  verify: (ids: string[]) => Promise<void>;
  finish: (result: string, posts?: Saved[]) => Promise<void>;
  close: () => void;
  changed: () => boolean;
  destination: string;
};
async function readSource(query: string): Promise<Source> {
  const res = await window.fetch('/hub/api/composer?' + query, {
    cache: 'no-store',
  });
  if (!res.ok)
    throw new Error(
      (await res.json().catch(() => ({}))).error ||
        'Impossibile aprire il post.'
    );
  return res.json();
}
// everything a save would send
function snapshot() {
  const state = useLaunchStore.getState();
  return JSON.stringify([
    state.global,
    state.internal,
    state.tags,
    state.repeater,
    state.date,
    state.channelDates,
    state.selectedIntegrations.map((p) => [
      p.integration.id,
      p.ref?.current?.getValues?.().settings,
    ]),
  ]);
}
// the first of these comes before any change the user can make
const interactions = [
  'pointerdown',
  'keydown',
  'click',
  'beforeinput',
  'input',
  'paste',
  'drop',
];
function initialDate(
  day: string | null,
  at: string | null,
  existing?: Existing
) {
  if (existing) return fromUtc(existing.posts[0].publishDate);
  const next = newDayjs().add(30, 'minute').startOf('minute');
  // The planned time of an episode, as an instant in any timezone.
  if (at && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00\.000Z$/.test(at)) {
    const planned = fromUtc(at);
    if (planned.isValid() && planned.isAfter(next)) return planned;
  }
  if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) {
    const requested = newDayjs(day + 'T09:00:00');
    if (requested.isValid() && requested.format('YYYY-MM-DD') === day) {
      // Keep the requested day even if it is in the past. Only drafts may be saved then.
      if (day === newDayjs().format('YYYY-MM-DD')) return next;
      return requested;
    }
  }
  return next;
}

export function BrandComposer() {
  const query = useSearchParams().toString();
  return <Session key={query} query={query} />;
}
function Session({ query }: { query: string }) {
  const params = new URLSearchParams(query);
  const from = params.get('from') === 'contents' ? 'contents' : 'calendar';
  const destination = from === 'calendar' ? 'Calendario' : 'Contenuti';
  const url = new URLSearchParams();
  for (const key of ['brand', 'draft', 'post'])
    if (params.has(key)) url.set(key, params.get(key)!);
  // a copy starts from a post of the same brand and is saved as a new one
  const copying = params.has('copy');
  if (copying) url.set('post', params.get('copy')!);
  const sourceQuery = url.toString();
  const fetch = useFetch();
  const i18n = useTranslationSettings();
  const leaving = useRef(false);
  const sending = useRef(false);
  const opened = useRef('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    // Match the language of the Hub without changing the saved account preference.
    i18n.changeLanguage('it');
    const originalLocale = dayjs.locale();
    dayjs.locale('it');
    // The editor and the channel settings fill in after loading: compare with
    // the post as it was when the user first touched the page.
    const remember = () => {
      if (!opened.current && useLaunchStore.getState().global.length)
        opened.current = snapshot();
    };
    for (const name of interactions)
      window.addEventListener(name, remember, true);
    const protect = (e: BeforeUnloadEvent) => {
      if (!leaving.current && changed()) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', protect);
    return () => {
      dayjs.locale(originalLocale);
      window.removeEventListener('beforeunload', protect);
      for (const name of interactions)
        window.removeEventListener(name, remember, true);
    };
  }, [i18n]);

  const { data, error, isLoading, mutate } = useSWR(
    ['composer', query],
    async () => {
      const [source, list] = await Promise.all([
        readSource(sourceQuery),
        fetch('/integrations/list'),
      ]);
      if (!list.ok) throw Error('Canali non disponibili.');
      const { integrations }: { integrations: Integrations[] } =
        await list.json();
      const available = integrations.filter(
        (c) =>
          source.channelIds.includes(c.id) &&
          !c.disabled &&
          !c.inBetweenSteps &&
          Providers.some((p) => p.identifier === c.identifier)
      );
      const disabledChannels = integrations.filter((c) =>
        source.disabledChannelIds.includes(c.id)
      );
      let existing: Existing | undefined;
      if (source.post) {
        const res = await fetch(
          '/posts/group/' + encodeURIComponent(source.post.group)
        );
        if (!res.ok)
          throw Error('Il post è cambiato. Riaprilo dal calendario.');
        const group: Existing = await res.json();
        const channel = integrations.find((c) => c.id === group.integration);
        if (
          group.posts?.[0]?.id !== source.post.id ||
          group.integration !== source.post.integrationId ||
          !available.some((c) => c.id === group.integration)
        )
          throw Error(
            channel?.refreshNeeded
              ? 'Il canale di questo post va ricollegato. Fallo da “Gestisci i canali”, poi riapri il post.'
              : channel?.disabled
              ? 'Il canale di questo post è disattivato. Riattivalo da “Gestisci i canali”, poi riapri il post.'
              : 'Il canale di questo post non è disponibile. Verifica il collegamento al brand.'
          );
        existing = {
          ...group,
          siblings: (group.siblings || []).filter((s) =>
            available.some((c) => c.id === s.integration)
          ),
        };
      }
      if (copying && existing) {
        const slot = await fetch(
          '/posts/find-slot/' + encodeURIComponent(existing.integration)
        );
        const date = slot.ok
          ? fromUtc((await slot.json()).date)
          : initialDate(null, null);
        const copy = [existing, ...existing.siblings];
        return {
          source,
          available,
          disabledChannels,
          copy,
          date: date.locale('it'),
        };
      }
      const date = initialDate(
        params.get('day'),
        params.get('at'),
        existing
      ).locale('it');
      return { source, available, disabledChannels, existing, date };
    },
    {
      revalidateOnFocus: false,
      revalidateOnReconnect: false,
      revalidateIfStale: false,
      shouldRetryOnError: false,
    }
  );

  function leave(result?: string) {
    leaving.current = true;
    const back = new URL('/hub/', window.location.origin);
    const scoped = from === 'contents' && params.get('section') === 'brand';
    back.hash =
      scoped && params.get('brand')
        ? encodeURIComponent(params.get('brand')!) + '/contents'
        : from;
    const episode = params.get('episode');
    if (from === 'contents' && episode && /^[a-f0-9-]{36}$/.test(episode)) {
      back.hash += '/episode/' + episode + '/publications';
    }
    for (const key of ['week', 'month', 'selected', 'section'])
      if (params.has(key)) back.searchParams.set(key, params.get(key)!);
    if (result) back.searchParams.set('saved', result);
    window.location.replace(back.href);
  }
  const close = () => leave();
  // an upload in progress and a save that did not finish count as changes
  function changed() {
    return (
      sending.current ||
      useLaunchStore.getState().locked ||
      (!!opened.current && opened.current !== snapshot())
    );
  }
  const brand = data?.source.brand;
  const brandHref =
    brand && brand.id !== 'unassigned'
      ? '/hub/#' + encodeURIComponent(brand.id) + '/overview'
      : '/hub/#brands';
  const problem =
    error?.message ||
    (!isLoading &&
      !data?.available.length &&
      (data?.disabledChannels.length
        ? 'I canali di questo brand sono disattivati. Riattivane uno da “Gestisci i canali”.'
        : 'Collega un canale attivo per preparare un post per questo brand.'));
  if (!data || problem || notice)
    return (
      <main className="composer-message">
        <Image
          width="40"
          height="40"
          src="/hub/static/logo.svg"
          alt="Brand Folio"
        />
        <h1>{notice || problem || 'Apertura del compositore…'}</h1>
        {problem && (
          <>
            <a href={brandHref}>Gestisci i canali</a>
            <button type="button" onClick={() => mutate()}>
              Riprova
            </button>
          </>
        )}
        {(problem || notice) && (
          <button type="button" onClick={close}>
            ← {destination}
          </button>
        )}
      </main>
    );
  const { source, existing, copy, available, disabledChannels, date } = data;
  const composer: ComposerSession = {
    source: copy ? { ...source, post: undefined } : source,
    disabledChannels,
    destination,
    close,
    changed,
    async verify(ids) {
      sending.current = true;
      const current = await readSource(sourceQuery);
      if (
        !ids.length ||
        ids.some((id) => !current.channelIds.includes(id)) ||
        current.post?.group !== source.post?.group ||
        current.draft?.version !== source.draft?.version
      )
        throw Error(
          'Il post, la bozza o i canali sono cambiati. Riapri il compositore prima di continuare.'
        );
    },
    async finish(result, posts) {
      if (source.draft && posts) {
        try {
          const linked = await window.fetch('/hub/api/composer/link', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              brand: source.brand.id,
              draft: source.draft.id,
              version: source.draft.version,
              postIds: posts.map((p) => p.postId),
            }),
          });
          if (!linked.ok) throw Error();
        } catch {
          leaving.current = true;
          setNotice(
            'Post salvato nel calendario. Collegamento alla bozza non riuscito. Riapri il post dal calendario per evitare duplicati.'
          );
          return;
        }
      }
      leave(result);
    },
  };
  const editor = (
    <AddEditModal
      allIntegrations={available}
      integrations={available}
      date={date}
      composer={composer}
      customClose={close}
      reopenModal={() => window.location.reload()}
      mutate={() => {}}
      copy={copy}
      onlyValues={
        source.draft
          ? [{ content: source.draft.content, image: source.draft.media }]
          : undefined
      }
    />
  );
  return (
    <DNDProvider>
      {existing ? (
        <ExistingDataContextProvider value={existing}>
          {editor}
        </ExistingDataContextProvider>
      ) : (
        editor
      )}
    </DNDProvider>
  );
}
