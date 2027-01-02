import SafeImage from '@gitroom/react/helpers/safe.image';
import { useRef } from 'react';
import { getTimezone } from '../layout/set.timezone';
import type { Integrations } from '../launches/calendar.context';
import { useLaunchStore } from './store';
import { PlatformIcon } from '../ui/platform.icon.component';
import type { ComposerSession } from './brand-composer';
type Source = ComposerSession['source'];

export function ComposerHeading({
  session,
  onBack,
}: {
  session: ComposerSession;
  onBack: () => void;
}) {
  const {
    source: { brand, draft, post },
    destination,
  } = session;
  return (
    <header className="compose-heading">
      <button
        type="button"
        onClick={onBack}
        aria-label={'Torna a ' + destination}
      >
        <span aria-hidden="true">←</span> {destination}
      </button>
      <div className="compose-identity">
        {brand.logoId ? (
          <SafeImage
            width={40}
            height={40} alt="" src={'/hub/api/assets/' + brand.logoId} />
        ) : (
          <span style={{ background: brand.color }}>
            {brand.name.slice(0, 2).toUpperCase()}
          </span>
        )}
        <div>
          <small>{brand.name}</small>
          <h1>{draft?.title || (post ? 'Modifica post' : 'Nuovo post')}</h1>
        </div>
      </div>
      <small className="compose-zone">{getTimezone()}</small>
    </header>
  );
}
const providerNames: Record<string, string> = {
  'instagram-standalone': 'Instagram',
  instagram: 'Instagram',
  facebook: 'Facebook',
  youtube: 'YouTube',
  'tiktok-business': 'TikTok',
  tiktok: 'TikTok',
  'linkedin-page': 'LinkedIn · Pagina aziendale',
  linkedin: 'LinkedIn · Profilo personale',
  x: 'X',
};
export function ComposerChannels({
  source,
  disabledChannels,
}: {
  source: Source;
  disabledChannels: Integrations[];
}) {
  const {
    integrations,
    selectedIntegrations,
    addOrRemoveSelectedIntegration,
    internal,
    global,
    addInternalValue,
    current,
    setCurrent,
    setHide,
    locked,
  } = useLaunchStore();
  const initialized = useRef(new Set<string>());
  function focus(id: string) {
    if (current === id) return;
    setHide(true);
    setCurrent(id);
  }
  function toggle(c: Integrations, selected: boolean) {
    const variant = source.draft?.overrides[c.id];
    addOrRemoveSelectedIntegration(
      c,
      {
        ...(variant?.youtubeTitle && { title: variant.youtubeTitle }),
        ...(variant?.postType && { post_type: variant.postType }),
      }
    );
    if (!selected && variant?.content && !initialized.current.has(c.id)) {
      initialized.current.add(c.id);
      addInternalValue(
        0,
        c.id,
        global.map((item, index) =>
          index ? item : { ...item, content: variant.content }
        )
      );
      focus(c.id);
    }
  }
  const targets = selectedIntegrations.map((s) => s.integration);
  function name(c: Integrations) {
    const label = providerNames[c.identifier] || c.display || c.identifier;
    return targets.filter((t) => t.identifier === c.identifier).length > 1
      ? label + ' · ' + c.name
      : label;
  }
  return (
    <section className="compose-targets">
      {!source.post && (
        <>
          <div className="compose-label">
            Canali{' '}
            <span>
              {targets.length} di {integrations.length}
            </span>
          </div>
          <div className="compose-options">
            {integrations.map((c) => {
              const selected = targets.some((t) => t.id === c.id);
              return (
                <button
                  type="button"
                  key={c.id}
                  data-hub-publish-target
                  disabled={locked}
                  aria-pressed={selected}
                  onClick={() => toggle(c, selected)}
                >
                  <PlatformIcon identifier={c.identifier} size={20} />
                  <span>
                    <strong>
                      {providerNames[c.identifier] || c.display || c.identifier}
                    </strong>
                    <small>{c.name}</small>
                  </span>
                  <span aria-hidden="true" className="compose-check">
                    {selected ? '✓' : ''}
                  </span>
                </button>
              );
            })}
            {disabledChannels.map((c) => (
              <button
                type="button"
                key={c.id}
                data-hub-publish-target
                // light: the page is always light, so the brand mark is the dark one
                className="compose-disabled light"
                disabled={true}
                title={c.name}
              >
                <PlatformIcon identifier={c.identifier} size={20} inactive />
                <span>
                  <strong>
                    {providerNames[c.identifier] || c.display || c.identifier}
                  </strong>
                  <small>Disattivato · {c.name}</small>
                </span>
                <span aria-hidden="true" className="compose-check" />
              </button>
            ))}
          </div>
          {!!disabledChannels.length && (
            <small className="compose-note">
              Per riattivare un canale apri la pagina del brand e premi
              Gestisci.
            </small>
          )}
        </>
      )}
      <div
        className="compose-tabs"
        role="group"
        aria-label="Testo da modificare"
      >
        {!source.post && (
          <button
            type="button"
            aria-pressed={current === 'global'}
            onClick={() => focus('global')}
            disabled={locked}
          >
            Testo comune
          </button>
        )}
        {targets.map((c) => (
          <button
            type="button"
            key={c.id}
            disabled={locked}
            aria-pressed={current === c.id}
            onClick={() => focus(c.id)}
          >
            {name(c)}
            {!source.post &&
              internal.some((i) => i.integration.id === c.id) && (
                <span>Variante</span>
              )}
          </button>
        ))}
      </div>
    </section>
  );
}
