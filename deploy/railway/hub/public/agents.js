async function renderAgents(section = 'connect') {
  const pages = {
    connect: 'Connessione MCP',
    access: 'Chiavi e permessi',
    downloads: 'Skill e CLI',
  };
  if (!Object.hasOwn(pages, section)) section = 'connect';
  $('#breadcrumb').textContent = 'Impostazioni / Agenti e API';
  $('#app').innerHTML =
    '<div class="agent-page">' +
    heading(
      'Agenti e API',
      'Configura gli strumenti che lavorano con i tuoi brand.'
    ) +
    '<nav class="tabs">' +
    Object.entries(pages)
      .map(
        ([id, label]) =>
          `<a href="#agents/${id}" class="tab ${
            id === section ? 'active' : ''
          }" ${id === section ? 'aria-current="page"' : ''}>${label}</a>`
      )
      .join('') +
    '</nav><div id="agent-view">Caricamento…</div></div>';
  const view = $('#agent-view');
  try {
    const info = await api('/agents');
    if (!view.isConnected) return;
    if (section === 'access') return agentKeys(view, info);
    if (section === 'downloads') return agentDownloads(view, info);
    agentConnection(view);
  } catch (e) {
    view.textContent = e.message;
  }
}
function copyAgentText(id, source) {
  bind(id, async () => {
    await navigator.clipboard.writeText($(source).textContent);
    toast('Copiato negli appunti.');
  });
}
function agentConnection(view) {
  const host = location.origin + '/api/mcp';
  view.innerHTML = `<div class="agent-grid"><section class="card">
  <h2>Collega un client</h2>
  <div class="pair"><div class="field"><label for="agent-client">Client</label><select id="agent-client"><option>Codex</option><option>Claude Code</option><option>Cursor</option><option>Altro client HTTP</option></select></div>
  <div class="field"><label for="agent-auth">Accesso</label><select id="agent-auth"><option value="key">Chiave agente</option><option value="oauth">OAuth del workspace</option></select></div></div>
  <p id="agent-guide"></p><pre id="agent-snippet"></pre>
  <div class="actions"><button class="btn" id="agent-copy">Copia configurazione</button><a class="text-link" href="#agents/access">Gestisci chiavi →</a></div>
  <p class="small">Il client deve poter raggiungere questa istanza. Se usi Tailscale, collegalo alla stessa rete privata.</p></section>
  <section class="card"><h2>Verifica la connessione</h2><p>Prova una chiave e consulta gli strumenti disponibili. Il test esegue solo letture.</p>
  <div class="field"><label for="agent-token">Chiave agente</label><input id="agent-token" type="password" placeholder="bh_…" autocomplete="off" spellcheck="false"></div>
  <button class="btn secondary" id="agent-test">Testa connessione</button><p class="agent-status" role="status" id="agent-result"></p><ul class="agent-tools" id="agent-tools"></ul></section></div>`;
  function update() {
    const oauth = $('#agent-auth').value === 'oauth',
      url = oauth ? location.origin + '/mcp-oauth-dynamic' : host;
    const client = $('#agent-client').value;
    const guide = oauth
      ? 'OAuth concede accesso al workspace. Completa il login nel client.'
      : 'Imposta BRANDHUB_API_KEY nel client con una chiave dedicata. Tieni il segreto fuori dai file condivisi.';
    let snippet, where;
    if (client === 'Codex') {
      where =
        'Aggiungi a ~/.codex/config.toml. ' +
        (oauth ? 'Poi esegui codex mcp login brandhub.' : '');
      snippet =
        '[mcp_servers.brandhub]\nurl = "' +
        url +
        '"' +
        (oauth ? '' : '\nbearer_token_env_var = "BRANDHUB_API_KEY"');
    } else if (client === 'Claude Code') {
      where = 'Salva nel file .mcp.json del progetto.';
      snippet = JSON.stringify(
        {
          mcpServers: {
            brandhub: {
              type: 'http',
              url,
              ...(oauth
                ? {}
                : { headers: { Authorization: 'Bearer ${BRANDHUB_API_KEY}' } }),
            },
          },
        },
        null,
        2
      );
    } else if (client === 'Cursor') {
      where = 'Salva nel file .cursor/mcp.json del progetto.';
      snippet = JSON.stringify(
        {
          mcpServers: {
            brandhub: {
              url,
              ...(oauth
                ? {}
                : {
                    headers: {
                      Authorization: 'Bearer ${env:BRANDHUB_API_KEY}',
                    },
                  }),
            },
          },
        },
        null,
        2
      );
    } else {
      where = 'Scegli Streamable HTTP.';
      snippet = url + (oauth ? '' : '\nAuthorization: Bearer <chiave agente>');
    }
    $('#agent-snippet').textContent = snippet;
    $('#agent-guide').textContent = where + ' ' + guide;
  }
  $('#agent-client').onchange = $('#agent-auth').onchange = update;
  update();
  copyAgentText('agent-copy', '#agent-snippet');
  bind('agent-test', async () => {
    const result = $('#agent-result'),
      list = $('#agent-tools'),
      token = $('#agent-token').value.trim();
    $('#agent-token').value = '';
    list.replaceChildren();
    result.textContent = 'Verifica in corso…';
    try {
      if (!token.startsWith('bh_')) throw Error('Inserisci una chiave agente.');
      const res = await fetch(host, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        headers: {
          Authorization: 'Bearer ' + token,
          'Content-Type': 'application/json',
          Accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'tools/list',
          params: {},
        }),
      });
      if (!res.ok)
        throw Error(
          'Accesso non riuscito. Controlla la chiave e la sua validità.'
        );
      const body = await res.text();
      const tools = JSON.parse(body.match(/^data: *(.*)$/m)?.[1] || body).result
        .tools;
      result.textContent =
        'Connessione riuscita · ' + tools.length + ' strumenti';
      list.innerHTML = tools
        .map(
          (t) =>
            `<li><strong>${esc(t.name)}</strong><p>${esc(
              t.description
            )}</p></li>`
        )
        .join('');
    } catch (error) {
      result.textContent = error.message;
    }
  });
}
function agentProfile(info, permissions) {
  return (
    Object.keys(info.presets).find((id) =>
      info.catalog.every(
        (f) => info.presets[id].permissions[f.id] === permissions[f.id]
      )
    ) || 'custom'
  );
}
function agentKeys(view, info) {
  const { keys, manage, included, presets, catalog } = info;
  if (included === false) {
    view.innerHTML =
      '<section class="card"><h2>Agenti e API</h2><p>Claude, ChatGPT e le chiavi API sono compresi nei piani a pagamento.</p><a class="btn" href="/billing">Vedi i piani</a></section>';
    return;
  }
  if (!manage) {
    view.innerHTML =
      '<section class="card">Solo gli amministratori possono gestire le chiavi.</section>';
    return;
  }
  view.innerHTML = `<section class="card"><div class="heading"><div><h2>Chiavi attive · ${
    keys.length
  }</h2>
    <p>Usa una chiave per agente. MCP e CLI condividono gli stessi permessi.</p></div>
    <button class="btn" id="new-agent">Crea chiave</button></div>
    ${
      keys
        .map((k) => {
          const profile = agentProfile(info, k.permissions);
          const writes = catalog.filter((f) => k.permissions[f.id] === 'write');
          return `<div class="agent-entry">
        <div><strong>${esc(k.name)}</strong>
        <span class="agent-preset">${
          k.legacy
            ? 'Permessi precedenti'
            : esc(presets[profile]?.label || 'Personalizzato')
        }</span>
        <p>${
          k.brandIds
            ? k.brandIds
                .map((id) =>
                  esc(
                    state.brands.find((b) => b.id === id)?.data.name ||
                      'Brand non disponibile'
                  )
                )
                .join(', ')
            : 'Tutti i brand'
        }
        · ${
          writes.length === 1
            ? 'Modifica consentita per ' + esc(writes[0].label)
            : writes.length
            ? writes.length + ' aree modificabili'
            : 'Sola lettura'
        }${k.publish ? ' · Pubblicazione' : ''}${
            k.purge ? ' · Eliminazione definitiva' : ''
          }</p>
        <small>Ultimo utilizzo · ${
          k.lastUsed ? esc(new Date(k.lastUsed).toLocaleString('it-IT')) : 'Mai'
        }</small>
        <details><summary>Dettagli della chiave</summary><small>ID ${esc(
          k.id
        )} · versione ${k.revision}</small>
        <ul>${catalog
          .filter((f) => k.permissions[f.id])
          .map(
            (f) =>
              `<li>${esc(f.label)} · ${
                k.permissions[f.id] === 'read'
                  ? 'Lettura'
                  : f.read
                  ? 'Modifica'
                  : 'Consentito'
              }</li>`
          )
          .join('')}</ul></details>
        </div><div class="agent-buttons">
        <button class="btn secondary" id="edit-${k.id}">Modifica</button>
        <button class="btn secondary revoke" id="revoke-${
          k.id
        }">Revoca</button></div>
      </div>`;
        })
        .join('') ||
      '<p>Nessuna chiave attiva. Inizia con i soli brand necessari.</p>'
    }
  </section>`;
  for (const key of keys) {
    bind('revoke-' + key.id, async () => {
      if (!confirm('Revocare la chiave «' + key.name + '»?')) return;
      await api('/agents/' + key.id, { method: 'DELETE' });
      await renderAgents('access');
    });
    bind('edit-' + key.id, () => agentKeyForm(view, info, key));
  }
  bind('new-agent', () => agentKeyForm(view, info));
}

function agentKeyForm(view, info, key) {
  const { catalog, presets } = info;
  const formatRow = (f) => {
    const choices = [
      ['', 'Nessuno'],
      ...(f.read ? [['read', 'Lettura']] : []),
      ...(f.write ? [['write', f.read ? 'Modifica' : 'Consenti']] : []),
    ];
    return `<label class="agent-right"><span>${esc(f.label)}
      ${
        f.allBrands || f.writeAllBrands
          ? '<small>' +
            (f.allBrands
              ? 'Richiede tutti i brand'
              : 'Modifica solo con tutti i brand') +
            '</small>'
          : ''
      }
      </span><select name="${f.id}" data-permission>
      ${choices
        .map(([value, name]) => `<option value="${value}">${name}</option>`)
        .join('')}
      </select></label>`;
  };
  dialog(
    key ? 'Modifica permessi' : 'Nuova chiave agente',
    `
    <form id="key-form">
      <div class="pair">${field('name', 'Nome agente', key?.name)}
        <div class="field"><label for="agent-preset">Profilo</label><select id="agent-preset">
          ${Object.entries(presets)
            .map(([id, p]) => `<option value="${id}">${esc(p.label)}</option>`)
            .join('')}
          <option value="custom">Personalizzato</option></select></div>
      </div>
      <fieldset><legend>Brand accessibili</legend>
        <label class="agent-check"><input type="checkbox" name="all">Tutti i brand, anche futuri</label>
        <div class="agent-checks">${state.brands
          .map(
            (b) =>
              `<label class="agent-check"><input type="checkbox" name="brand" value="${esc(
                b.id
              )}" ${key?.brandIds?.includes(b.id) ? 'checked' : ''}>${esc(
                b.data.name
              )}</label>`
          )
          .join('')}
        </div>
      </fieldset>
      <div class="agent-rights-head"><h3>Permessi</h3><span id="agent-count"></span></div>
      <p class="small">Sono sempre visibili lo stato della chiave e l’elenco dei brand consentiti. La modifica include la lettura della stessa area.</p>
      ${catalog.map(formatRow).join('')}
      <div class="agent-submit">
        <div><span class="small" id="agent-note"></span><p role="alert" id="key-error"></p></div>
        <button type="submit" class="btn">${
          key ? 'Salva permessi' : 'Genera chiave'
        }</button>
      </div>
    </form>`
  );
  const form = $('#key-form');
  const control = (name) => form.elements.namedItem(name);
  const preset = $('#agent-preset');
  const all = control('all');
  const button = form.querySelector('button[type=submit]');
  control('name').maxLength = 80;
  control('name').required = true;
  all.checked = key?.brandIds === null;
  const grants = () =>
    Object.fromEntries(
      catalog.map(({ id }) => [id, control(id).value]).filter(([, v]) => v)
    );
  function refresh() {
    form.querySelector('.agent-checks').hidden = all.checked;
    for (const f of catalog) {
      const item = control(f.id);
      item.disabled = f.allBrands && !all.checked;
      if (item.disabled) item.value = '';
      if (f.writeAllBrands) {
        item.querySelector('[value=write]').disabled = !all.checked;
        if (!all.checked && item.value === 'write') item.value = 'read';
      }
    }
    const p = grants();
    preset.value = agentProfile(info, p);
    const total = Object.values(p).length;
    const edits = Object.values(p).filter((v) => v === 'write').length;
    $('#agent-count').textContent =
      total +
      (total === 1 ? ' area' : ' aree') +
      ' · ' +
      edits +
      (edits === 1 ? ' modificabile' : ' modificabili');
    $('#agent-note').textContent = [
      p.publish && 'Può pubblicare.',
      p.purge && 'Può eliminare definitivamente.',
      p.bingManage && 'Può cambiare o scollegare il sito Bing e rimuoverne lo storico.',
      p.bingImport && 'Può importare ed eliminare report Bing locali.',
      p.keyPolicies &&
        'Può modificare altre chiavi entro i propri permessi. Solo un amministratore può assegnare questa delega.',
      key
        ? 'La stessa chiave avrà i nuovi permessi al prossimo utilizzo.'
        : 'Una sola chiave per MCP e CLI.',
    ]
      .filter(Boolean)
      .join(' ');
    $('#key-error').textContent = '';
  }
  function apply(p) {
    for (const f of catalog) control(f.id).value = p[f.id] || '';
    refresh();
  }
  apply(key?.permissions || presets.reader.permissions);
  form.onchange = (event) => {
    if (event.target === preset) {
      if (preset.value === 'custom') return apply({});
      if (preset.value === 'admin') {
        if (
          !confirm(
            'Il profilo Amministratore include tutti i brand, anche futuri, la pubblicazione e l’eliminazione definitiva. Continuare?'
          )
        )
          return refresh();
        all.checked = true;
      }
      apply(presets[preset.value].permissions);
    } else refresh();
  };
  form.onsubmit = async (e) => {
    e.preventDefault();
    if (button.disabled) return;
    const brandIds = all.checked ? null : new FormData(form).getAll('brand');
    if (brandIds?.length === 0) {
      $('#key-error').textContent = 'Seleziona almeno un brand.';
      return;
    }
    const body = {
      name: control('name').value,
      brandIds,
      permissions: grants(),
    };
    if (key) body.revision = key.revision;
    button.disabled = true;
    try {
      const result = await api(key ? '/agents/' + key.id : '/agents', {
        method: key ? 'PUT' : 'POST',
        body: JSON.stringify(body),
      });
      if (form.isConnected) {
        dialogDirty = false;
        if (key) {
          $('#dialog').close();
          toast('Permessi aggiornati.');
        } else {
          form.innerHTML =
            '<p>Salva la chiave in un gestore di segreti. Sarà visibile solo qui, fino alla chiusura.</p><pre class="agent-code" id="new-token"></pre><button type="button" class="btn" id="copy-token">Copia chiave</button>';
          $('#new-token').textContent = result.key;
          copyAgentText('copy-token', '#new-token');
        }
      }
      if (view.isConnected) await renderAgents('access');
    } catch (error) {
      button.disabled = false;
      if (form.isConnected)
        form.querySelector('[role=alert]').textContent = error.message;
    }
  };
}
function agentDownloads(view, info) {
  const url = location.origin + '/hub/static/';
  view.innerHTML = `<div class="agent-grid"><section class="card"><span class="badge">v${esc(
    info.version
  )}</span><h2>Skill Brand Folio</h2><p>Guida per gestire brand, rubriche, episodi e contenuti per canale, dalla revisione ai risultati di ogni pubblicazione. Estrai lo ZIP nella cartella delle skill del client.</p>
  <div class="actions"><a class="btn" href="/hub/static/brand-hub.zip" download>Scarica ZIP</a><a class="btn secondary" href="/hub/static/SKILL.md" download>Scarica SKILL.md</a></div>
  <h3>Installazione per Codex</h3><pre id="agent-install"></pre><button class="btn secondary" id="copy-install">Copia comando</button></section>
  <section class="card"><span class="badge">Node.js 22+</span><h2>CLI Brand Folio</h2><p>Carica file locali e usa le operazioni MCP dal terminale. Salva la chiave in un file privato con permessi 600.</p>
  <a class="btn" href="/hub/static/brandhub.mjs" download>Scarica CLI</a><pre id="agent-cli"></pre><button class="btn secondary" id="copy-cli">Copia comandi</button>
  <details><summary>Esempi di utilizzo</summary><pre>brandhub brands list\nbrandhub editorial todo --brand ID\nbrandhub series list --brand ID\nbrandhub episodes get EPISODIO --brand ID\nbrandhub calendar --brand ID\nbrandhub tools brandSeriesSave</pre></details></section></div>`;
  $('#agent-install').textContent =
    'mkdir -p ~/.codex/skills && curl -fsS ' +
    url +
    'brand-hub.zip -o ~/.codex/skills/brand-hub.zip && unzip -n ~/.codex/skills/brand-hub.zip -d ~/.codex/skills';
  $('#agent-cli').textContent =
    'mkdir -p ~/.local/bin && curl -fsS ' +
    url +
    'brandhub.mjs -o ~/.local/bin/brandhub && chmod 755 ~/.local/bin/brandhub\n~/.local/bin/brandhub auth login --url ' +
    location.origin +
    ' --key-file ~/.config/brandhub/key\n~/.local/bin/brandhub status';
  copyAgentText('copy-install', '#agent-install');
  copyAgentText('copy-cli', '#agent-cli');
}
