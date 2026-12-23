const uiPaths = {
  social:
    '<circle cx="6" cy="12" r="3"/><circle cx="18" cy="5" r="3"/><circle cx="18" cy="19" r="3"/><path d="m9 10.5 6-4m-6 7 6 4"/>',
  search: '<circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/>',
  trend: '<path d="M3 3v18h18M7 15l4-5 3 3 6-8m-5 0h5v5"/>',
  web: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5C6.5 8 6.5 16 12 21.5 17.5 16 17.5 8 12 2.5Z"/>',
  ios: '<path fill="currentColor" stroke="none" d="M16.5 1.6c.2 2.5-1.6 4.7-4.1 4.8-.2-2.2 1.7-4.6 4.1-4.8ZM20.2 8.6a5.6 5.6 0 0 0-4.7-2.2c-1.6 0-2.5.9-3.5.9-1 0-2-.9-3.6-.8-3 .1-5.3 2.8-5.3 6.2 0 3.8 3.1 9.5 5.5 9.5 1.4 0 2.1-.9 3.8-.9 1.6 0 2.1.9 3.6.9 2.1 0 4.1-3.8 4.8-5.7-3.9-1.4-4.4-6-.6-7.9Z"/>',
  android:
    '<path d="m6.8 8.1-2-3.5m12.4 3.5 2-3.5"/><path fill="currentColor" stroke="none" fill-rule="evenodd" d="M1 17.9C1.4 11 5.9 6.8 12 6.8S22.6 11 23 17.9ZM7 14.6a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 1 0 0 2.4Zm10 0a1.2 1.2 0 1 0 0-2.4 1.2 1.2 0 1 0 0 2.4Z"/>',
  phone:
    '<rect x="5.5" y="2" width="13" height="20" rx="3"/><path d="M11 18.5h2M10 5h4"/>',
  next: '<path d="m9 6 6 6-6 6"/>',
  prev: '<path d="m15 6-6 6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  list: '<path d="M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11"/>',
  code: '<path d="M7 6 1.5 12 7 18m10-12 5.5 6-5.5 6M14 4l-4 16"/>',
  brands:
    '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
  connections:
    '<path d="M9 7H6a5 5 0 0 0 0 10h3m6-10h3a5 5 0 0 1 0 10h-3M8 12h8"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.4"/>',
  filters:
    '<path d="M3 7h3m4 0h11M3 17h11m4 0h3"/><circle cx="8" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  calendar:
    '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M7 3v4m10-4v4M3 11h18"/>',
  channel:
    '<rect x="3" y="4" width="18" height="14" rx="2"/><path d="M8 22h8m-4-4v4"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3m3 0-1 13H7L6 7m4 4v5m4-5v5"/>',
  more: '<path stroke-width="3" d="M5 12h.01M12 12h.01M19 12h.01"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
};
function uiIcon(name) {
  return (
    '<svg class="ui-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    uiPaths[name] +
    '</svg>'
  );
}
