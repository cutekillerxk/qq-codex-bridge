'use strict';
const shapes = {
  book: 'M12 6c-3-2-6-2-10-1v14c4-1 7-1 10 1 3-2 6-2 10-1V5c-4-1-7-1-10 1Zm0 0v14',
  external: 'M10 5H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-5M14 3h7v7M21 3 10 14',
  star: 'M12 2.9 14.9 9l6.7.9-4.9 4.7 1.2 6.5-5.9-3.2-5.9 3.2 1.2-6.5-4.9-4.7L9.1 9Z',
  chat: 'M21 12a9 9 0 0 1-9 9H4l1.4-4A9 9 0 1 1 21 12Z M8 10h8m-8 4h5',
  gauge: 'M3 3h7v9H3z M14 3h7v5h-7z M3 16h7v5H3z M14 12h7v9h-7z',
  robot: 'M7 6h10a3 3 0 0 1 3 3v8a3 3 0 0 1-3 3H7a3 3 0 0 1-3-3V9a3 3 0 0 1 3-3z M12 2v4 M2 11v4m20-4v4M9 11v2m6-2v2 M10 16h4',
  folder: 'M3 19V5a1 1 0 0 1 1-1h5l2.5 3H20a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z M3 10h18',
  code: 'm7 6-5 6 5 6m10-12 5 6-5 6M14 3l-4 18',

  log: 'M7 3h9l4 4v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h2ZM15 3v5h5M8 9h3M8 13h8M8 17h6',
  help: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M9 9a3 3 0 1 1 4 2.83c-1 .37-1 1-1 2M12 17h.01',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0 M15 15l6 6',
  plus: 'M5 12h14M12 5v14',
  refresh: 'M20 10A8 8 0 0 0 6 6L3 9m0-5v5h5M4 14a8 8 0 0 0 14 4l3-3m-5 0h5v5',
  power: 'M12 2v10M6 5.8a9 9 0 1 0 12 0',
  spark: 'M10 4q0 8 8 8-8 0-8 8 0-8-8-8 8 0 8-8ZM19 2v6m-3-3h6m-2 12v4m-2-2h4',
  down: 'm6 9 6 6 6-6',
  up: 'm6 15 6-6 6 6',
  right: 'm9 6 6 6-6 6',
  arrow: 'M12 20V4m-7 7 7-7 7 7',
  swap: 'M3 8h17l-4-4M21 16H4l4 4',
  check: 'm4 12 5 5L20 6',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0 M12 6v6l4 3',
  branch: 'M6 5a2 2 0 1 1 0-.1M6 7v10m0 2a2 2 0 1 1 0-.1M6 16c0-7 12 0 12-9m0-2a2 2 0 1 1 0-.1',
  copy: 'M9 9h11v12H9z M15 5V3H3v12h2',
  lock: 'M5 10h14v11H5z M8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  shield: 'm12 2 8 3v6q0 7-8 11-8-4-8-11V5z M8.5 12l2.5 2.5 5-5',
  trash: 'M3 6h18M5 6l1 15h12l1-15M9 6V3h6v3m-5 4v7m4-7v7',
  x: 'M6 6l12 12m0-12L6 18',
  terminal: 'M4 5h16a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z M7 9l3 3-3 3m6 0h4',
  person: 'M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 6 0 0 1 16 0',
  stop: 'M5 5h14v14H5z',
  play: 'M6 4v16l14-8z',
  phone: 'M7 2h10a1 1 0 0 1 1 1v18a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM10 18h4',
  addFolder: 'M3 19V5a1 1 0 0 1 1-1h5l2.5 3H20a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1zM12 10v7m-3.5-3.5h7',
  warning: 'M12 3 2 20h20z M12 10v3.5m0 3.5h.01',
  tune: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-5 2v4',
};
function icon(name, size = 18) {
  return '<svg aria-hidden="true" width="' + size + '" height="' + size + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' + (shapes[name] || '') + '"/></svg>';
}
document.querySelectorAll('[data-icon]').forEach(node => { node.innerHTML = icon(node.dataset.icon); });
