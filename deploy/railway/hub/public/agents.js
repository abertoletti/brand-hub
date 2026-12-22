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
function agentKeys(view, { keys, manage }) {
  if (!manage) {
    view.innerHTML =
      '<section class="card">Solo gli amministratori possono gestire le chiavi.</section>';
    return;
  }
  view.innerHTML = `<section class="card"><div class="heading"><div><h2>Chiavi attive · ${
    keys.length
  }</h2><p>Usa una chiave per agente. La revoca blocca le richieste successive.</p></div><button class="btn" id="new-agent">Crea chiave</button></div>
  ${
    keys
      .map(
        (k) =>
          `<div class="agent-entry"><div><strong>${esc(k.name)}</strong><p>${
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
          } · Lettura${k.write ? ' · Scrittura' : ''}${
            k.publish ? ' · Pubblicazione' : ''
          }${k.purge ? ' · Eliminazione definitiva' : ''}</p><small>Ultimo utilizzo · ${
            k.lastUsed ? new Date(k.lastUsed).toLocaleString('it-IT') : 'Mai'
          }</small></div><button class="btn secondary revoke" id="revoke-${esc(
            k.id
          )}">Revoca</button></div>`
      )
      .join('') ||
    '<p>Nessuna chiave attiva. Inizia con la sola lettura dei brand necessari.</p>'
  }</section>`;
  for (const key of keys)
    bind('revoke-' + key.id, async () => {
      if (!confirm('Revocare la chiave di ' + key.name + '?')) return;
      await api('/agents/' + key.id, { method: 'DELETE' });
      await renderAgents('access');
    });
  bind('new-agent', () => {
    dialog(
      'Nuova chiave agente',
      `<form id="key-form">${field('name', 'Nome agente')}
      <label class="agent-check"><input type="checkbox" name="all">Tutti i brand, anche futuri</label>
      <div class="agent-checks">${
        state.brands
          .map(
            (b) =>
              `<label class="agent-check"><input type="checkbox" name="brand" value="${esc(
                b.id
              )}">${esc(b.data.name)}</label>`
          )
          .join('') || 'Crea un brand o scegli tutti i brand.'
      }</div>
      <p>La lettura è inclusa.</p>
      <label class="agent-check"><input type="checkbox" name="write">Scrittura e caricamento materiali</label>
      <label class="agent-check"><input type="checkbox" name="publish">Programmazione e pubblicazione sui social</label>
      <label class="agent-check"><input type="checkbox" name="purge">Eliminazione definitiva dal Cestino e delle credenziali</label>
      <p class="small">Senza eliminazione definitiva l’agente può solo spostare nel Cestino e ripristinare. Richiede la scrittura. Con scrittura su tutti i brand è possibile creare brand e spostare canali.</p>
      <p role="alert" id="key-error"></p><button class="btn" type="submit">Genera chiave</button></form>`
    );
    const form = $('#key-form');
    form.elements.all.onchange = () =>
      form
        .querySelectorAll('[name=brand]')
        .forEach((el) => (el.disabled = form.elements.all.checked));
    form.onsubmit = async (e) => {
      e.preventDefault();
      const fd = new FormData(form),
        button = form.querySelector('button');
      if (button.disabled) return;
      button.disabled = true;
      try {
        const { key } = await api('/agents', {
          method: 'POST',
          body: JSON.stringify({
            name: fd.get('name'),
            brandIds: fd.has('all') ? null : fd.getAll('brand'),
            write: fd.has('write'),
            publish: fd.has('publish'),
            purge: fd.has('purge'),
          }),
        });
        form.innerHTML =
          '<p>Salva la chiave in un gestore di segreti. Sarà visibile solo qui, fino alla chiusura.</p><pre class="agent-code" id="new-token"></pre><button type="button" class="btn" id="copy-token">Copia chiave</button>';
        $('#new-token').textContent = key;
        copyAgentText('copy-token', '#new-token');
        if (view.isConnected) await renderAgents('access');
      } catch (error) {
        button.disabled = false;
        form.querySelector('[role=alert]').textContent = error.message;
      }
    };
  });
}
function agentDownloads(view, info) {
  const url = location.origin + '/hub/static/';
  view.innerHTML = `<div class="agent-grid"><section class="card"><span class="badge">v${esc(
    info.version
  )}</span><h2>Skill Brand Hub</h2><p>Guida per gestire brand, rubriche, episodi e contenuti per canale, dalla revisione ai risultati di ogni pubblicazione. Estrai lo ZIP nella cartella delle skill del client.</p>
  <div class="actions"><a class="btn" href="/hub/static/brand-hub.zip" download>Scarica ZIP</a><a class="btn secondary" href="/hub/static/SKILL.md" download>Scarica SKILL.md</a></div>
  <h3>Installazione per Codex</h3><pre id="agent-install"></pre><button class="btn secondary" id="copy-install">Copia comando</button></section>
  <section class="card"><span class="badge">Node.js 22+</span><h2>CLI Brand Hub</h2><p>Carica file locali e usa le operazioni MCP dal terminale. Salva la chiave in un file privato con permessi 600.</p>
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
