/* The calendar editor and Hub share one sidebar and one display preference.
 * Keep navigation independent of the two applications' CSS and routers. */
(() => {
  const links = [
    [
      'brands',
      'Brand',
      '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    ],
    [
      'calendar',
      'Calendario',
      '<rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 14h2m4 0h2m-8 3h2"/>',
    ],
    [
      'contents',
      'Contenuti',
      '<path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9zm0 0v6h6M8 13h8m-8 4h5"/>',
    ],
    [
      'media',
      'Media',
      '<rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="8" cy="9" r="1.5"/><path d="m4 18 5-5 3 3 5-6 4 5"/>',
    ],
    ['analytics', 'Analytics', '<path d="M3 3v18h18M8 16v-5m5 5V6m5 10V9"/>'],
    [
      'settings',
      'Impostazioni',
      '<path d="M3 7h3m5 0h10M3 17h10m5 0h3M11 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0m7 10a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0"/>',
    ],
  ];
  const icon = (path) =>
    `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
  const key = 'brandhub:sidebar';
  class BrandNavigation extends HTMLElement {
    static observedAttributes = ['current'];
    connectedCallback() {
      if (this.shadowRoot) return;
      const root = this.attachShadow({ mode: 'open' });
      root.innerHTML = `<style>
        :host{display:block;flex:none;color:#20352d;font:14px/1.35 "Segoe UI",system-ui,sans-serif;--w:212px}
        *{box-sizing:border-box}
        nav{position:sticky;top:0;width:var(--w);height:100dvh;background:#fffefb;display:flex;flex-direction:column;padding:23px 15px 16px;border-right:1px solid #d8dfd4}
        .top,a,button{display:flex;align-items:center;gap:11px}
        .top{padding:0 3px;font-size:18px;font-weight:680;letter-spacing:-.7px;gap:8px;margin-bottom:32px;white-space:nowrap}
        a,button{color:#526358;min-height:44px;background:transparent;font:inherit;font-weight:550;cursor:pointer;text-decoration:none;padding:10px 12px;border-radius:9px;border:none;position:relative}
        button{margin-left:auto;padding:5px;min-height:32px}
        a+a{margin-top:5px}
        a:hover,button:hover{background:#edf2e8;color:#234d42}
        :focus-visible{outline:2px solid #234d42;outline-offset:2px}
        a[aria-current]{background:#e2edde;font-weight:650;color:#193e34}
        .label{margin-top:16px;padding:22px 10px 10px;letter-spacing:.08em;font-weight:660;text-transform:uppercase;font-size:11px;color:#586b60;border-top:1px solid #d8dfd4}
        .bottom{margin-top:auto;padding-top:13px;border-top:1px solid #d8dfd4}
        svg{flex:none;width:19px;height:19px}
        .close{display:none}
        @media(min-width:1026px){
          :host([compact]){--w:72px}
          :host([compact]) nav{padding-inline:10px}
          :host([compact]) .top{flex-direction:column;margin-bottom:16px}
          :host([compact]) button{margin:auto}
          :host([compact]) .toggle svg{transform:rotate(180deg)}
          :host([compact]) span{display:none}
          :host([compact]) .label{padding:0;margin:13px 5px}
          :host([compact]) a{justify-content:center}
          :host([compact]) a:is(:hover,:focus-visible) span{position:absolute;display:block;left:100%;margin-left:7px;white-space:nowrap;color:white;background:#20352d;padding:7px 10px;border-radius:8px;font-size:13px;pointer-events:none}
        }
        @media(max-width:1025px){.toggle{display:none}.close{display:flex}nav{width:min(265px,86vw)}}
        @media(max-height:510px){nav{overflow-y:auto;padding-top:12px}.top{margin-bottom:10px}.label{padding-top:10px;margin-top:8px}}
      </style><nav aria-label="Menu principale"><div class="top"><img width="33" height="33" alt="" src="/hub/static/logo.svg"><span>Brand Folio</span>
      <button class="toggle">${icon(
        '<path d="m18 7-5 5 5 5M10 7l-5 5 5 5"/>'
      )}</button>
      <button class="close" aria-label="Chiudi menu">${icon(
        '<path d="M5 5l14 14m0-14L5 19"/>'
      )}</button></div>
      ${links
        .map(
          ([id, text, path]) =>
            `${
              id === 'calendar'
                ? '<div class="label"><span>Area editoriale</span></div>'
                : ''
            }${
              id === 'settings' ? '<div class="bottom">' : ''
            }<a href="/hub/#${id}" data-page="${id}" aria-label="${text}">${icon(
              path
            )}<span>${text}</span></a>${id === 'settings' ? '</div>' : ''}`
        )
        .join('')}</nav>`;
      const toggle = root.querySelector('.toggle');
      const setCompact = (compact) => {
        this.toggleAttribute('compact', compact);
        toggle.title = compact ? 'Espandi menu' : 'Riduci a icone';
        toggle.setAttribute('aria-label', toggle.title);
        toggle.setAttribute('aria-expanded', String(!compact));
      };
      let compact = false;
      try {
        compact = localStorage.getItem(key) === '1';
      } catch {}
      setCompact(compact);
      toggle.onclick = () => {
        setCompact(!this.hasAttribute('compact'));
        try {
          localStorage.setItem(key, this.hasAttribute('compact') ? '1' : '0');
        } catch {}
      };
      root.addEventListener('click', (event) => {
        if (event.target.closest('a,.close'))
          this.dispatchEvent(new Event('dismiss'));
      });
      this.attributeChangedCallback();
    }
    attributeChangedCallback() {
      this.shadowRoot?.querySelectorAll('a').forEach((el) => {
        if (el.dataset.page === this.getAttribute('current'))
          el.setAttribute('aria-current', 'page');
        else el.removeAttribute('aria-current');
      });
    }
  }
  if (!customElements.get('brand-navigation'))
    customElements.define('brand-navigation', BrandNavigation);
})();
