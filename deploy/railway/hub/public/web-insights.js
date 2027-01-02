function indexPanel(el, brandId, site) {
  el.innerHTML = `<form class="web-filters"><label class="web-wide">URL della proprietà<input required name="url" type="url" maxlength="2048" placeholder="${esc(
    site.website || 'https://',
  )}"></label><button class="btn">Controlla URL</button></form>
 <small>Stato dell’ultima versione nota a Google. Il controllo non avvia una scansione.</small><div data-check aria-live="polite"></div>`;
  const form = el.querySelector('form');
  form.onsubmit = (e) => {
    e.preventDefault();
    inspectPage(
      el.querySelector('[data-check]'),
      brandId,
      site.version,
      form.elements.url.value,
    );
  };
}
async function inspectPage(el, brandId, version, url) {
  const run = document.createElement('div');
  el.replaceChildren(run);
  run.innerHTML = reportSkeleton('index');
  try {
    const { index: r } = await webCall('brandUrlInspection', {
      brandId,
      version,
      url,
    });
    const labels = {
      coverageState: 'Copertura',
      verdict: 'Esito Google',
      lastCrawlTime: 'Ultima scansione',
      robotsTxtState: 'Robots.txt',
      indexingState: 'Indicizzazione',
      pageFetchState: 'Recupero pagina',
      userCanonical: 'Canonica dichiarata',
      googleCanonical: 'Canonica scelta da Google',
      crawledAs: 'Scansione da',
    };
    run.innerHTML = `<dl class="web-facts">${Object.entries(labels)
      .map(
        ([k, label]) =>
          `<dt>${label}</dt><dd>${esc(
            k === 'lastCrawlTime' && r[k]
              ? new Date(r[k]).toLocaleString('it-IT')
              : (r[k] ?? '—'),
          )}</dd>`,
      )
      .join('')}</dl>`;
  } catch (e) {
    showError(run, e, () => inspectPage(el, brandId, version, url));
  }
}
async function seoGoals(el, brandId) {
  el.innerHTML = reportSkeleton('goals');
  let data;
  try {
    data = await webCall('brandSeoGoalsList', { brandId });
  } catch (e) {
    return showError(el, e, () => seoGoals(el, brandId));
  }
  if (data.state !== 'connected') {
    el.textContent = 'Collega Search Console nella scheda del brand.';
    return;
  }
  const { goals, version, brandVersion } = data;
  const scope = { brandId, version, brandVersion };
  el.innerHTML = `<p class="web-meta">${
    goals.length
      ? 'Ultimi 28 giorni consolidati rispetto ai 28 precedenti.'
      : 'Nessun obiettivo attivo per questa proprietà.'
  }</p>
 <button class="btn secondary" data-create>Nuovo obiettivo</button><div data-editor></div>`;
  const editor = el.querySelector('[data-editor]');
  function edit(g = {}) {
    const field = (name, label, attrs = '') =>
      `<label>${label}<input name="${name}" value="${esc(
        g[name] ?? '',
      )}" ${attrs}></label>`;
    editor.innerHTML = `<form class="web-filters web-editor">
    ${field('intent', 'Intento', 'required maxlength="120"')}
    ${field(
      'country',
      'Paese · 3 lettere',
      'required placeholder="ITA" pattern="[A-Za-z]{3}"',
    )}
    <label>Dispositivo<select name="device">${webOptions(
      { ALL: 'Tutti', MOBILE: 'Mobile', DESKTOP: 'Desktop', TABLET: 'Tablet' },
      g.device,
    )}</select></label>
    ${field('queryRegex', 'Ricerche · regex RE2', 'required maxlength="4096"')}
    ${field(
      'excludeBrandRegex',
      'Escludi marchio · regex facoltativa',
      'maxlength="4096"',
    )}
    ${field(
      'expectedUrl',
      'Pagina attesa',
      'type="url" required maxlength="2048"',
    )}
    <label>Metrica<select name="metric">${webOptions(
      webLabels,
      g.metric,
    )}</select></label>
    ${field(
      'baseline',
      'Valore iniziale',
      'type="number" step="any" min="0" required',
    )}
    ${field('target', 'Traguardo', 'type="number" step="any" min="0" required')}
    ${field('deadline', 'Scadenza', 'type="date" required')}
    <small class="web-wide">Per il CTR usa una percentuale, ad esempio 2,5 per il 2,5%. Per la posizione scegli un numero più basso.</small>
    <div class="web-actions"><button class="btn">Salva obiettivo</button><button type="button" class="text-link">Annulla</button></div>
    </form>`;
    const form = editor.querySelector('form');
    if (g.metric === 'ctr')
      for (const k of ['baseline', 'target'])
        form.elements[k].value = Number((100 * g[k]).toFixed(8));
    form.querySelector('[type=button]').onclick = () =>
      editor.replaceChildren();
    form.elements.intent.focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      const goal = Object.fromEntries(new FormData(form));
      for (const k of ['baseline', 'target'])
        goal[k] = Number(goal[k]) / (goal.metric === 'ctr' ? 100 : 1);
      goal.country = goal.country.toUpperCase();
      const button = form.querySelector('button');
      button.disabled = true;
      try {
        await webCall('brandSeoGoalSave', {
          ...scope,
          goalId: g.goalId,
          goalVersion: g.goalVersion || 0,
          goal,
        });
        await seoGoals(el, brandId);
      } catch (e) {
        toast(e.message, true);
        button.disabled = false;
      }
    };
  }
  el.querySelector('[data-create]').onclick = () => edit();
  for (const g of goals) {
    const item = document.createElement('article');
    item.className = 'web-goal';
    const metric = g.metric;
    item.innerHTML = `<h4>${esc(g.intent)}</h4><small>${esc(g.country)} · ${esc(
      g.device,
    )} · entro il ${webDate(g.deadline)}</small>
    <p>${webLabels[metric]} · ${webNumber(
      metric,
      g.baseline,
    )} → <strong>${webNumber(metric, g.target)}</strong></p>
    <small>Pagina attesa · ${esc(g.expectedUrl)}</small>
    <div class="web-actions"><button class="btn secondary" data-check>Misura</button>
    <button class="text-link" data-inspect>Verifica indice</button><button class="text-link" data-edit>Modifica</button><button class="text-link" data-archive>Archivia</button></div>
    <div data-progress aria-live="polite"></div><div data-inspection aria-live="polite"></div>`;
    el.append(item);
    const record = {
      brandId,
      version,
      goalId: g.goalId,
      goalVersion: g.goalVersion,
    };
    item.querySelector('[data-edit]').onclick = () => edit(g);
    item.querySelector('[data-archive]').onclick = async () => {
      if (!confirm('Archiviare l’obiettivo “' + g.intent + '”?')) return;
      try {
        await webCall('brandSeoGoalArchive', {
          ...record,
          brandVersion,
          confirm: true,
        });
        await seoGoals(el, brandId);
      } catch (e) {
        toast(e.message, true);
      }
    };
    item.querySelector('[data-inspect]').onclick = () =>
      inspectPage(
        item.querySelector('[data-inspection]'),
        brandId,
        version,
        g.expectedUrl,
      );
    const measure = item.querySelector('[data-check]');
    measure.onclick = async () => {
      const dest = item.querySelector('[data-progress]');
      dest.innerHTML = reportSkeleton('progress', {
        label: 'risultati dell’obiettivo',
      });
      measure.disabled = true;
      try {
        const d = await webCall('brandSeoGoalReport', record);
        const p = d.progress;
        dest.innerHTML = `<p>${webValue(d.totals, metric)} · ${
          p.reached == null
            ? 'Dati insufficienti'
            : p.reached
              ? 'Traguardo raggiunto'
              : 'Traguardo da raggiungere'
        }</p>
         <small>${webDate(d.dates.current.startDate)} – ${webDate(
           d.dates.current.endDate,
         )} · Prima pagina per impressioni · ${esc(p.leadingPage || '—')}</small>
         <p>${
           p.expectedPage?.current
             ? 'Pagina attesa · ' +
               webNumber('impressions', p.expectedPage.current.impressions) +
               ' impressioni'
             : 'Pagina attesa assente dalle righe disponibili per il periodo.'
         }</p>
         <small>Le query anonime sono escluse. ${
           d.nextCursor || d.coverage.truncated.current
             ? 'Sono mostrate solo le prime pagine.'
             : ''
         }</small>`;
      } catch (e) {
        showError(dest, e, measure.onclick);
      } finally {
        measure.disabled = false;
      }
    };
  }
}
function gaPlatformRows(data, manager) {
  const { pending, defaults } = data;
  const apps =
    pending?.appStreams || data.availableApps || data.appStreams || [];
  const selected = new Set(
    defaults?.appStreamIds ?? (data.appStreams || []).map((s) => s.streamId),
  );
  const labels = {
    saved: data.automaticApps
      ? 'Inclusa automaticamente per questo brand.'
      : 'Scelta salvata.',
    excluded: 'Esclusa dalla selezione manuale.',
    test: 'Verifica l’ambiente di prova.',
    duplicate: 'Più flussi hanno lo stesso identificativo.',
    changed: 'Identificativo cambiato. Controlla il flusso.',
    store: 'Identificativo associato al brand nello store.',
    domain: 'Identificativo coerente con il dominio del brand.',
    approved_id: 'Identificativo già approvato per il brand.',
    review: 'Controlla che l’app appartenga al brand.',
  };
  function row(icon, name, subtitle, info, input, on, review = false) {
    return `<div class="ga-platform">
      <span class="ga-symbol">${uiIcon(icon)}</span>
      <div class="ga-name"><div><strong>${name}</strong>${reportInfo(name, info)}</div>
        <small>${esc(subtitle)}${review ? ' · Da verificare' : ''}</small>
      </div>
      ${manager ? `<label class="ga-toggle"><input type="checkbox" role="switch" aria-label="${name} · ${esc(subtitle)}" ${input} ${on ? 'checked' : ''}><span></span></label>` : `<small>${on ? 'Attivo' : 'Disattivato'}</small>`}
    </div>`;
  }
  const host = new URL(data.website).hostname;
  const web = row(
    'web',
    'Web in tempo reale',
    host,
    '<span>Include l’intero flusso web. Disattivalo se raccoglie anche altri domini. Lo storico del sito resta disponibile.</span>',
    'data-live-web',
    defaults?.realtimeWeb ?? data.realtimeWeb,
  );
  const native = apps
    .map((s) => {
      const reason = defaults?.reasons?.[s.streamId];
      const review = ['review', 'duplicate', 'changed', 'test'].includes(
        reason,
      );
      return row(
        s.platform,
        s.platform === 'ios' ? 'iOS' : 'Android',
        s.streamName || s.appId,
        `<span>${labels[reason] || 'Inclusa nei report del brand.'}</span><span>${esc(s.appId)} · ID ${esc(s.streamId)}</span>`,
        `data-native value="${esc(s.streamId)}"`,
        selected.has(s.streamId),
        review,
      );
    })
    .join('');
  return `<div class="ga-platforms" role="group" aria-label="Piattaforme di Google Analytics">${web}${native}</div>`;
}

function bindGaPlatforms(el, data) {
  const find = (sel) => el.querySelector(sel);
  const live = find('[data-live-web]');
  const apps = [...el.querySelectorAll('[data-native]')];
  const choices = [live, ...apps];
  const initial = choices.map((input) => input.checked);
  const setup = !!data.pending || data.platformsConfigured === false;
  const stream = find('[data-stream]');
  const defaults = data.defaults;
  let automatic = !!defaults?.automaticApps;
  const update = () => {
    const dirty =
      choices.some((input, i) => input.checked !== initial[i]) ||
      automatic !== !!defaults?.automaticApps ||
      (!!stream && stream.value !== (defaults?.webStreamId || ''));
    const count = choices.filter((input) => input.checked).length;
    const msg = setup || dirty ? 'selezionate' : 'attive';
    find('[data-count]').textContent =
      choices.length === 1
        ? 'Tempo reale Web ' + (live.checked ? 'attivo' : 'disattivato')
        : `${count} su ${choices.length} ${msg}`;
    find('[data-ga-actions]').hidden = !dirty && !setup;
    find('[data-undo]').hidden = !dirty;
    if (stream) find('[data-link]').disabled = !stream.value;
  };
  for (const input of choices) input.onchange = update;
  if (stream) {
    stream.value = defaults?.webStreamId || '';
    stream.onchange = () => {
      live.checked = stream.value === defaults?.webStreamId && initial[0];
      update();
    };
  }
  find('[data-undo]').onclick = () => {
    choices.forEach((input, i) => (input.checked = initial[i]));
    if (stream) stream.value = defaults?.webStreamId || '';
    automatic = !!defaults?.automaticApps;
    update();
    live.focus();
  };
  const reset = find('[data-auto-apps]');
  if (reset)
    reset.onclick = () => {
      automatic = true;
      for (const input of apps)
        input.checked = data.automaticAppStreamIds.includes(input.value);
      reset.closest('details').open = false;
      update();
      (apps[0] || live).focus();
    };
  update();
  return () => {
    if (
      !setup &&
      automatic === !!defaults?.automaticApps &&
      apps.every((input, i) => input.checked === initial[i + 1])
    )
      return { realtimeWeb: live.checked };
    const matchesAuto = apps.every(
      (input) =>
        input.checked ===
        (data.automaticAppStreamIds || defaults?.appStreamIds || []).includes(
          input.value,
        ),
    );
    return {
      appStreamIds: apps
        .filter((input) => input.checked)
        .map((input) => input.value),
      ...(automatic && matchesAuto ? { automaticApps: true } : {}),
      realtimeWeb: live.checked,
    };
  };
}

function gaPicker(catalog, selectedId) {
  const { properties, propertyId, website, selectionEnvironment } = catalog;
  const host = new URL(website).hostname;
  const savedMissing =
    propertyId && !properties.some((p) => p.propertyId === propertyId);
  const blocked =
    savedMissing && catalog.source === 'pending' && catalog.state === 'connected';
  const items = properties
    .map((p) => {
      const name = [p.propertyName, p.accountName, p.propertyId]
        .filter(Boolean)
        .join(' · ');
      return `<option value="${esc(p.propertyId)}" ${
        p.propertyId === selectedId ? 'selected' : ''
      }>${esc(name)}</option>`;
    })
    .join('');
  return `<div class="ga-picker">
    <small>${esc(host)} · ${
    selectionEnvironment === 'production' ? 'Produzione' : 'Test'
  }</small>
    ${
      savedMissing
        ? `<p role="alert">La proprietà salvata ${esc(
            propertyId,
          )} non è disponibile per questo account e dominio. Controlla l’accesso o scegli un altro account Google.</p>`
        : ''
    }
    ${
      items
        ? `<div class="web-filters"><label>Proprietà GA4
      <select name="propertyId" ${blocked ? 'disabled' : ''}><option value="">Scegli proprietà…</option>${items}</select>
    </label></div>`
        : '<p role="status">Nessuna proprietà accessibile con un flusso web per questo dominio.</p>'
    }
    ${
      selectedId && propertyId && selectedId !== propertyId
        ? `<p role="alert">Passaggio da ${esc(propertyId)} a ${esc(
            selectedId,
          )}. I dati delle due proprietà potrebbero non essere confrontabili.</p>`
        : ''
    }
    <span role="status" data-preview-status></span>
  </div>`;
}

async function gaSettings(el, brandId, guarded, review = null) {
  const title = '<h2>Google Analytics 4</h2>';
  const here = new URL(location.href);
  if (here.searchParams.has('ga4')) {
    const result = here.searchParams.get('ga4');
    here.searchParams.delete('ga4');
    history.replaceState(null, '', here);
    const messages = {
      select: 'Verifica le piattaforme da associare.',
      cancelled: 'Collegamento annullato.',
      unavailable:
        'Nessuno stream web con lo stesso hostname del sito. Verifica gli indirizzi in GA4 e Brand Folio.',
      expired: 'Richiesta scaduta. Ricarica e riprova.',
      denied:
        'Verifica i permessi sulla proprietà e le API Analytics Admin e Data.',
      missing: 'Verifica l’ID della proprietà GA4.',
    };
    toast(
      Object.hasOwn(messages, result)
        ? messages[result]
        : 'Collegamento GA4 non riuscito.',
      result !== 'select',
    );
  }
  el.innerHTML = title + reportSkeleton('settings');
  try {
    let data, linkError;
    try {
      data =
        review?.data ||
        (await webCall(
          state.canManageTeam
            ? 'brandAnalyticsStreams'
            : 'brandAnalyticsStatus',
          { brandId },
        ));
    } catch (error) {
      // A revoked grant must not hide reconnect and disconnect controls.
      if (!state.canManageTeam) throw error;
      linkError = error;
      data = await webCall('brandAnalyticsStatus', {
        brandId,
        localOnly: true,
      });
    }
    if (!el.isConnected) return;
    const { version, brandVersion, pending } = data;
    const scope = { brandId, version, brandVersion };
    const env = { production: 'Produzione', test: 'Test' };
    const live = data.state === 'connected';
    const manager = state.canManageTeam;
    const catalog = review?.catalog;
    const choosing = manager && (data.selectProperty || catalog);
    const showPlatforms = (pending || (live && !choosing)) && !linkError;
    const source = pending || data;
    el.innerHTML = `<div class="ga-heading"><div>${title}
        ${
          showPlatforms
            ? `<div class="ga-meta">${env[source.environment]}${
                manager ? ' · <span role="status" data-count></span>' : ''
              }</div>`
            : ''
        }
      </div>${
        live && !pending
          ? `<button class="text-link" data-open>Apri Utilizzo ${uiIcon(
              'next',
            )}</button>`
          : ''
      }</div>`;
    const add = (html) => el.insertAdjacentHTML('beforeend', html);
    if (!live && !pending && !choosing)
      add(
        `<p class="small">${
          !data.website
            ? 'Salva prima il sito del brand.'
            : data.state === 'website_changed'
            ? 'Sito modificato. Ricollega lo stream.'
            : 'Collega sito e app per misurare acquisizione e utilizzo.'
        }</p>`,
      );
    if (live && !pending)
      el.querySelector('[data-open]').onclick = guarded(() => {
        setSelection([brandId]);
        navigate('analytics/usage');
      });
    if (linkError) add(`<p role="alert">${esc(linkError.message)}</p>`);
    if (catalog) add(gaPicker(catalog, data.selection?.propertyId));
    if (choosing && !catalog)
      add(
        '<p role="status" data-loading-properties>Caricamento proprietà GA4…</p>',
      );
    if (pending)
      add(`<div class="web-filters"><label>Flusso web · ${esc(
        pending.propertyName || pending.propertyId,
      )}
      <select data-stream><option value="">Scegli flusso…</option>${webOptions(
        Object.fromEntries(
          pending.streams.map((s) => [
            s.streamId,
            [s.streamName, s.host, s.streamId].filter(Boolean).join(' · '),
          ]),
        ),
      )}</select></label></div>`);
    if (showPlatforms) {
      add(gaPlatformRows(data, manager));
      if (data.unavailableStreamIds?.length)
        add(
          '<p role="alert">Alcune app collegate non sono più disponibili in GA4. Controlla i flussi prima di salvare.</p>',
        );
    }
    if (!manager) return;
    if (showPlatforms) {
      if (pending || data.platformsConfigured === false)
        add(
          '<p class="small">Verifica le piattaforme del brand. Usa il tempo reale Web solo se il flusso è dedicato a questo sito.</p>',
        );
      add(`<div class="ga-actions" data-ga-actions hidden>
        <button type="button" class="text-link" data-undo>Annulla</button>
        ${
          pending
            ? '<button class="btn" data-link>Associa piattaforme</button>'
            : '<button class="btn" data-save-platforms>Salva modifiche</button>'
        }
      </div>`);
    }
    if (live && !choosing && !pending && !linkError)
      add(
        '<button type="button" class="text-link" data-properties>Scegli proprietà GA4</button>',
      );
    if (catalog && catalog.source === 'active')
      add(
        '<button type="button" class="text-link" data-cancel-choice>Annulla scelta</button>',
      );
    if (data.website || data.propertyId || pending)
      add(`<details class="ga-connection" ${
        (!live && !pending) || linkError ? 'open' : ''
      }>
        <summary>${
          live || pending ? 'Gestisci connessione' : 'Collega GA4'
        } ${uiIcon('down')}</summary>
        ${
          live
            ? `<p class="small">Proprietà ${esc(
                data.propertyId,
              )} · Flusso web ${esc(data.streamId)}${
                data.timeZone ? ' · ' + esc(data.timeZone) : ''
              }</p>`
            : ''
        }
        ${
          data.automaticAppStreamIds
            ? '<button type="button" class="text-link" data-auto-apps>Ripristina selezione automatica delle app</button>'
            : ''
        }
        ${
          data.website && data.configured
            ? `<form class="web-filters">
          ${
            linkError && data.propertyId
              ? `<label>Proprietà salvata<select name="propertyId" disabled><option>${esc(
                  data.propertyId,
                )} · Da ricollegare</option></select></label>`
              : ''
          }
          <label>Ambiente<select required name="environment"><option value="">Scegli…</option>${webOptions(
            env,
            data.selectionEnvironment ||
              pending?.environment ||
              data.environment,
          )}</select></label>
          <button class="btn secondary">${
            live || choosing ? 'Autorizza di nuovo Google' : 'Autorizza Google'
          } ↗</button></form>
          <small>Scegli l’account Google. Vedrai le proprietà con un flusso web per ${esc(
            new URL(data.website).hostname,
          )}.</small>`
            : data.website
            ? '<small>Configura il client Google sul server.</small>'
            : ''
        }
        ${
          data.propertyId || pending || choosing
            ? '<button class="text-link" data-unlink>Scollega GA4</button>'
            : ''
        }
      </details>`);
    const selection = showPlatforms ? bindGaPlatforms(el, data) : null;
    const form = el.querySelector('form');
    if (form)
      form.onsubmit = (e) => {
        e.preventDefault();
        guarded(async () => {
          try {
            location.assign(
              (
                await webCall('analytics-start', {
                  ...scope,
                  ...Object.fromEntries(new FormData(form)),
                })
              ).url,
            );
          } catch (e) {
            toast(e.message, true);
          }
        })();
      };
    const bind = (sel, fn) => {
      const btn = el.querySelector(sel);
      if (btn) btn.onclick = guarded(fn);
    };
    async function preview(list, propertyId, origin) {
      const selection = { propertyId, source: list.source };
      const next = propertyId
        ? await webCall('brandAnalyticsStreams', {
            brandId,
            version: list.version,
            brandVersion: list.brandVersion,
            selection,
          })
        : { ...list, selectProperty: true };
      if (origin.isConnected)
        await gaSettings(el, brandId, guarded, { catalog: list, data: next });
    }
    const picker = el.querySelector('.ga-picker select');
    if (picker) {
      // A blocked change (unsaved brand edits) must not show a different
      // property above the previous stream controls.
      picker.onchange = () => {
        const requested = picker.value;
        picker.value = data.selection?.propertyId || '';
        return guarded(async () => {
          const note = el.querySelector('[data-preview-status]');
          const save = el.querySelector('[data-link]');
          picker.disabled = true;
          const disabled = save?.disabled;
          if (save) save.disabled = true;
          note.textContent = 'Verifica della proprietà…';
          try {
            await preview(catalog, requested, picker);
            el.querySelector('.ga-picker select')?.focus();
          } catch (error) {
            picker.disabled = false;
            if (save) save.disabled = disabled;
            note.textContent = error.message;
          }
        })();
      };
    }
    async function loadProperties() {
      const trigger = el.querySelector('[data-properties]');
      if (trigger) trigger.disabled = true;
      const note =
        el.querySelector('[data-loading-properties]') ||
        document.createElement('p');
      note.setAttribute('data-loading-properties', '');
      note.setAttribute('role', 'status');
      note.textContent = 'Caricamento proprietà GA4…';
      if (trigger) trigger.after(note);
      try {
        const list = await webCall('brandAnalyticsProperties', { brandId });
        if (!note.isConnected) return;
        const only =
          list.properties.length === 1 &&
          list.properties[0].streams.length === 1 &&
          list.properties[0];
        const same = list.properties.find(
          (p) => p.propertyId === list.propertyId,
        );
        const choice = same || (!list.propertyId && only);
        if (choice) {
          try {
            await preview(list, choice.propertyId, note);
          } catch (error) {
            // A single unreadable property must not hide the other choices.
            await preview(list, null, note);
            const feedback = el.querySelector('[data-preview-status]');
            if (feedback) feedback.textContent = error.message;
          }
        } else await preview(list, null, note);
      } catch (error) {
        note.textContent = error.message;
        if (trigger) trigger.disabled = false;
        else {
          const retry = document.createElement('button');
          retry.className = 'text-link';
          retry.textContent = 'Riprova';
          retry.onclick = guarded(loadProperties);
          note.append(' ', retry);
        }
      }
    }
    bind('[data-properties]', loadProperties);
    bind('[data-cancel-choice]', () => gaSettings(el, brandId, guarded));
    const apply = async (streamId) => {
      if (el.hasAttribute('aria-busy')) return;
      el.setAttribute('aria-busy', 'true');
      const controls = [
        ...el.querySelectorAll('button:enabled, input:enabled, select:enabled'),
      ];
      try {
        controls.forEach((control) => (control.disabled = true));
        await webCall('brandAnalyticsConnect', {
          ...scope,
          streamId,
          ...(streamId && data.selection ? { selection: data.selection } : {}),
          ...(streamId ? selection() : {}),
        });
        await gaSettings(el, brandId, guarded);
        toast(
          !streamId
            ? 'GA4 scollegato.'
            : pending
            ? 'GA4 collegato.'
            : 'Piattaforme aggiornate.',
        );
      } catch (e) {
        toast(e.message, true);
      } finally {
        controls.forEach((control) => (control.disabled = false));
        el.removeAttribute('aria-busy');
      }
    };
    bind('[data-save-platforms]', () => apply(data.streamId));
    bind('[data-link]', () => {
      const id = el.querySelector('[data-stream]').value;
      return id ? apply(id) : toast('Scegli uno stream.', true);
    });
    bind('[data-unlink]', () => {
      if (confirm('Rimuovere il collegamento GA4 da Brand Folio?'))
        return apply(null);
    });
    if (choosing && !catalog) await loadProperties();
  } catch (e) {
    showError(el, e, () => gaSettings(el, brandId, guarded));
  }
}

function gaResults(d) {
  const { coverage: c, dates } = d;
  const notes = new Set();
  if (c.recentDataMayChange) notes.add('I dati recenti possono cambiare.');
  for (const period of [c.current, c.previous]) {
    if (period.thresholding) notes.add('Google applica soglie di privacy.');
    if (period.sampled) notes.add('Dati campionati.');
    if (period.otherRow) notes.add('Alcune righe sono raggruppate da Google.');
    if (period.restrictions) notes.add('Alcune metriche sono limitate.');
    if (period.truncated) notes.add('Limite di 5.000 righe per periodo.');
    if (period.emptyReasons?.length)
      notes.add('Google segnala un periodo senza dati.');
  }
  const names = {
    sessions: 'Sessioni',
    totalUsers: 'Utenti',
    engagedSessions: 'Con coinvolgimento',
    keyEvents: 'Eventi chiave totali',
    eventCount: 'Eventi',
    sessionKeyEventRate: 'Tasso evento scelto',
    estimatedSessionsWithKeyEvent: 'Sessioni stimate con evento',
  };
  const columns =
    d.group === 'events'
      ? ['eventCount', 'totalUsers', 'keyEvents']
      : [
          'sessions',
          'engagedSessions',
          'totalUsers',
          'keyEvents',
          ...(d.keyEvent
            ? ['sessionKeyEventRate', 'estimatedSessionsWithKeyEvent']
            : []),
        ];
  const label = {
    events: 'Evento',
    landing: 'Ingresso · dispositivo',
    sources: 'Sorgente / mezzo · canale',
    daily: 'Giorno · precedente',
  };
  function summary(k) {
    const current = d.totals.current?.[k];
    const previous = d.totals.previous?.[k];
    const rate = k === 'sessionKeyEventRate';
    const key = rate ? 'ctr' : k;
    return metricCard({
      label: names[k],
      value: current,
      before: previous,
      kind: key,
      dates,
      description: rate
        ? 'Quota di sessioni con almeno un evento ' +
          d.keyEvent +
          '. Variazione in punti percentuali.'
        : k === 'estimatedSessionsWithKeyEvent'
          ? 'Sessioni stimate dal tasso GA4 per ' + d.keyEvent + '.'
          : 'Totale calcolato da GA4 sul sito. Una persona può comparire in più righe.',
    });
  }
  function row(entry, title) {
    return `<tr><th scope="row" class="web-key">${esc(title)}</th>${columns
      .map((k) => {
        const format = (v) =>
          webNumber(k === 'sessionKeyEventRate' ? 'ctr' : k, v);
        return `<td><strong>${format(
          entry.current?.[k],
        )}</strong><br><small>${format(entry.previous?.[k])}</small></td>`;
      })
      .join('')}</tr>`;
  }
  const filters = [
    d.traffic === 'googleOrganic' ? 'Google / organico' : '',
    d.traffic === 'bingOrganic' ? 'Bing / organico' : '',
    d.filters?.countryId,
    d.filters?.deviceCategory,
    d.keyEvent,
  ]
    .filter(Boolean)
    .map(esc);
  return `${filters.length ? `<p class="web-meta">${filters.join(' · ')}</p>` : ''}
 ${notes.size ? '<p class="web-warning">' + [...notes].join(' ') + '</p>' : ''}
 <div class="metric-grid" aria-label="Totali">${columns
   .map(summary)
   .join('')}</div>
 <small>Periodo selezionato / precedente ${reportInfo('Dati web', `<span>${rangeLabel(dates.current)} e ${rangeLabel(dates.previous)}</span><span>${esc(d.timeZone)} · ${d.fetchedAt ? 'Aggiornato ' + new Date(d.fetchedAt).toLocaleString('it-IT') : ''}</span><span>Il secondo valore si riferisce al periodo precedente. Il trattino indica un dato assente.</span>`)}</small>
 <div class="web-scroll" tabindex="0"><table><thead><tr><th>${
   label[d.group]
 }</th>${columns
   .map((k) => '<th>' + names[k] + '</th>')
   .join('')}</tr></thead><tbody>
 ${d.rows
   .map((r) => row(r, gaRowLabel(d.group, r.keys)))
   .join('')}</tbody></table></div>
 <div class="web-actions"><small>${
   d.rowCount
     ? d.offset + 1 + '–' + (d.offset + d.rows.length) + ' di ' + d.rowCount
     : 'Nessuna riga disponibile'
 }</small>
 ${
   d.previousOffset != null
     ? '<button class="text-link" data-prev>← Precedenti</button>'
     : ''
 }
 ${
   d.nextOffset != null
     ? '<button class="text-link" data-next>Successive →</button>'
     : ''
 }</div>
 `;
}
function gaRowLabel(group, keys) {
  if (group === 'events') return keys.eventName;
  if (group === 'daily')
    return [keys.currentDate, keys.previousDate]
      .map((d) => (d ? d.replace(/^(....)(..)(..)$/, '$3/$2/$1') : '—'))
      .join(' · ');
  return Object.values(keys).join(' · ');
}

async function gaPanel(el, brandId) {
  el.innerHTML = reportSkeleton('ga4', { controls: true });
  let site;
  try {
    site = await webCall('brandAnalyticsStatus', { brandId });
  } catch (e) {
    return showError(el, e, () => gaPanel(el, brandId));
  }
  if (!el.isConnected) return;
  if (site.state !== 'connected') {
    el.innerHTML = sourceSetup(site, brandId, 'Google Analytics 4');
    return;
  }
  const events = site.keyEvents || [];
  const group = `<label class="inline-sort">Rapporto<select name="group">${webOptions(
    {
      events: 'Eventi ricevuti',
      landing: 'Pagine di ingresso',
      sources: 'Sorgenti',
      daily: 'Giorni',
    },
  )}</select></label>`;
  el.innerHTML = `${site.environment === 'test' ? '<div class="data-note">Ambiente di test</div>' : ''}
 <a class="text-link" href="#analytics/bing/${esc(brandId)}">Confronta Bing Webmaster Tools e GA4 →</a>
 <form>${reportPeriod({ custom: false, compare: false, leading: group })}
 <button class="text-link" type="button" data-match-dates hidden>Usa date Search Console</button>
 <button class="text-link" type="button" data-match-bing hidden>Usa date e traffico organico Bing</button>
 <div data-options hidden>
 <small>Eventi chiave configurati · ${esc(
   events.join(', ') || 'Nessuno',
 )}. Dati del sito, senza attribuzione alle singole ricerche.</small>
 <div class="web-filters">
 <label>Traffico<select name="traffic">${webOptions({
   all: 'Tutto',
   googleOrganic: 'Google / organico',
   bingOrganic: 'Bing / organico',
 })}</select></label>
 <label>Paese · 2 lettere<input name="countryId" placeholder="IT" pattern="[A-Za-z]{2}"></label>
 <label>Dispositivo<select name="device">${webOptions({
   '': 'Tutti',
   mobile: 'Mobile',
   desktop: 'Desktop',
   tablet: 'Tablet',
 })}</select></label>
 <label>Evento per sessione<select name="keyEvent" disabled><option value="">Nessuno</option>${webOptions(
   Object.fromEntries(events.map((e) => [e, e])),
 )}</select></label>
 <label>Dal<input name="startDate" type="date"></label><label>Al<input name="endDate" type="date"></label>
 <button class="btn">Applica</button><button type="reset" class="text-link">Azzera filtri</button></div>
 <small>Con le date vuote confronti gli ultimi 28 giorni terminati con i 28 precedenti, nel fuso GA4. Le stesse date in Search Console seguono l’ora del Pacifico.</small></div></form><div data-report aria-live="polite"></div>
 <details class="report-info"><summary>Fonte e copertura</summary>
 <p>${esc(site.propertyName)} · ${esc(site.streamName)} · ${esc(site.host)}</p><a class="text-link" href="#${esc(brandId)}/overview">Gestisci →</a></details>`;
  const form = el.querySelector('form'),
    result = el.querySelector('[data-report]');
  const filters = form.querySelector('[data-more]');
  const options = form.querySelector('[data-options]');
  let quickDays;
  const period = bindPeriod(form, {
    advanced: options,
    onPeriod: (n) => {
      quickDays = n;
      form.elements.startDate.value = form.elements.endDate.value = '';
      form.requestSubmit();
    },
  });
  form.addEventListener(
    'invalid',
    () => {
      if (options.hidden) filters.click();
    },
    true,
  );
  form.onreset = () => {
    form.elements.keyEvent.disabled = true;
    quickDays = undefined;
    period.active(28);
    run({});
  };
  const matchDates = form.querySelector('[data-match-dates]');
  const insights = el.parentElement;
  const matchBing = form.querySelector('[data-match-bing]');
  matchBing.hidden = !insights.dataset.bingStart;
  matchBing.onclick = () => {
    form.elements.startDate.value = insights.dataset.bingStart;
    form.elements.endDate.value = insights.dataset.bingEnd;
    form.elements.group.value = 'landing';
    form.elements.keyEvent.disabled = !events.length;
    form.elements.traffic.value = 'bingOrganic';
    form.elements.countryId.value = form.elements.device.value = '';
    form.requestSubmit();
  };
  matchDates.hidden = !insights.dataset.startDate;
  matchDates.onclick = () => {
    form.elements.startDate.value = insights.dataset.startDate;
    form.elements.endDate.value = insights.dataset.endDate;
    form.requestSubmit();
  };
  form.elements.group.onchange = () => {
    form.elements.keyEvent.disabled =
      !events.length || form.elements.group.value === 'events';
    if (options.hidden) form.requestSubmit();
  };
  let serial = 0;
  async function run(params) {
    const n = ++serial;
    result.innerHTML = reportSkeleton('ga4', {
      count:
        (params.group || 'events') === 'events' ? 3 : params.keyEvent ? 6 : 4,
    });
    try {
      const d = await webCall('brandAnalyticsReport', {
        brandId,
        version: site.version,
        ...params,
      });
      if (n !== serial) return;
      period.display(d.dates);
      result.innerHTML = gaResults(d);
      for (const [sel, offset] of [
        ['[data-prev]', d.previousOffset],
        ['[data-next]', d.nextOffset],
      ]) {
        const btn = result.querySelector(sel);
        if (btn) btn.onclick = () => run({ ...params, offset });
      }
    } catch (e) {
      if (n === serial) showError(result, e, () => run(params));
    }
  }
  form.onsubmit = (e) => {
    e.preventDefault();
    if (!options.hidden) {
      period.close();
      filters.focus({ preventScroll: true });
    }
    const params = Object.fromEntries(
      [...new FormData(form)].filter(([, v]) => v),
    );
    if (params.startDate || params.endDate) {
      quickDays = undefined;
      period.active(0);
    }
    if (quickDays) params.days = quickDays;
    run(params);
  };
  if (el.initialDays) {
    quickDays = el.initialDays;
    period.active(quickDays);
  }
  await run(quickDays ? { days: quickDays } : {});
}
