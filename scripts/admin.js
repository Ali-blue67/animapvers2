// Admin sign-in (shared by the welcome page and the app) and the room editor.
import { state, bootstrap, login, logout, saveRoom, resetRoom, addLegend, removeLegend, changeAdminPassword, changeKioskPassword, saveRouteSpeed } from './api.js';
import { isKiosk, kioskAvailable, startKiosk, stopKiosk } from './kiosk.js';
import { getLegends, legendOf, legendFill } from './campus-data.js';
import { createIcon } from './icons.js';

const el = (tag, props = {}, ...kids) => {
  const node = document.createElement(tag);
  Object.entries(props).forEach(([k, v]) => (k.startsWith('aria-') ? node.setAttribute(k, v) : (node[k] = v)));
  kids.forEach((k) => node.append(k));
  return node;
};

// ---------- Login dialog ----------
let dialog;
// The pop-up styles live in styles/dialogs.css; load them here too, so the sign-in box is never unstyled.
function ensureDialogStyles() {
  if (document.querySelector('link[href$="dialogs.css"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = 'styles/dialogs.css';
  document.head.appendChild(link);
}

function buildDialog() {
  ensureDialogStyles();
  const input = el('input', { type: 'password', id: 'admin-password', autocomplete: 'current-password', required: true, maxLength: 200 });
  const error = el('p', { className: 'form-error', role: 'alert' });
  const submit = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Sign in');
  const cancel = el('button', { type: 'button', className: 'btn btn-ghost' }, 'Cancel');
  const form = el('form', { className: 'login-form', method: 'dialog' },
    el('h2', { id: 'login-title' }, 'Admin sign in'),
    el('p', { className: 'login-lead' }, 'Staff only. Guests do not need to sign in.'),
    el('label', { htmlFor: 'admin-password' }, 'Password'), input, error,
    el('div', { className: 'login-actions' }, cancel, submit));
  dialog = el('dialog', { className: 'login-dialog' }, form);
  dialog.setAttribute('aria-labelledby', 'login-title');
  document.body.appendChild(dialog);

  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try {
      await login(input.value);
      input.value = '';
      dialog.close();
      if (!document.body.classList.contains('app')) location.href = 'app.html';
    } catch (err) {
      const s = err.status;
      if (err.message === 'Failed to fetch') error.textContent = 'Cannot reach the server. Open the site from your deployed address (or wrangler dev), not a plain file or Live Server.';
      else if (s === 404 || s === 405) error.textContent = 'The admin server (Worker) is not running at this address. Deploy it with wrangler, or open the wrangler dev address.';
      else if (s === 500) error.textContent = 'Server error: the database is probably not set up yet. Run the D1 schema step and the secrets step, then try again.';
      else error.textContent = err.message;
    } finally {
      submit.disabled = false;
    }
  });
}

export function openLogin() {
  if (!dialog) buildDialog();
  dialog.showModal();
  dialog.querySelector('input').focus();
}

// ---------- Header (top right) ----------
const onAppPage = () => document.body.classList.contains('app'); // the home page has no full-screen mode

// A small drop-down panel under a header button, holding a change-password form.
function passwordMenu({ title, help, save }) {
  const field = (id, label, auto) => {
    const input = el('input', { type: 'password', id, autocomplete: auto, maxLength: 200, required: true });
    return { input, row: [el('label', { htmlFor: id }, label), input] };
  };
  const cur = field(`${title}-cur`.replace(/\s/g, '-'), 'Current password', 'current-password');
  const next = field(`${title}-new`.replace(/\s/g, '-'), 'New password', 'new-password');
  const again = field(`${title}-again`.replace(/\s/g, '-'), 'Confirm new password', 'new-password');
  const msg = el('p', { className: 'form-note', role: 'status' });
  const btn = el('button', { type: 'submit', className: 'btn btn-primary btn-sm' }, 'Save new password');
  const form = el('form', { className: 'menu-form' },
    el('h3', {}, title), el('p', { className: 'menu-help' }, help),
    ...cur.row, ...next.row, ...again.row, msg, btn);
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.dataset.state = '';
    if (next.input.value !== again.input.value) { msg.dataset.state = 'error'; msg.textContent = 'The new passwords do not match.'; return; }
    if (next.input.value.length < 8) { msg.dataset.state = 'error'; msg.textContent = 'Use at least 8 characters.'; return; }
    btn.disabled = true;
    msg.textContent = 'Saving…';
    try {
      await save(cur.input.value, next.input.value, again.input.value);
      form.reset();
      msg.dataset.state = 'ok';
      msg.textContent = 'Password changed.';
    } catch (err) {
      msg.dataset.state = 'error';
      msg.textContent = err.message;
    } finally {
      btn.disabled = false;
    }
  });
  return el('div', { className: 'menu-panel', hidden: true }, form);
}

// Cute speed slider: a line with a circle. The middle is the original speed; left is slower, right is faster.
const speedToPos = (s) => (s <= 1 ? (s - 1) / 0.75 : (s - 1) / 2); // -1..1
const posToSpeed = (p) => Math.round((p <= 0 ? 1 + p * 0.75 : 1 + p * 2) * 100) / 100;
const speedLabel = (s) => (Math.abs(s - 1) < 0.03 ? 'Normal speed' : `${s < 1 ? 'Slower' : 'Faster'} \u00b7 ${s.toFixed(2).replace(/0$/, '')}\u00d7`);

function speedMenu() {
  const range = el('input', { type: 'range', id: 'speed-range', min: '-100', max: '100', step: '1', value: String(Math.round(speedToPos(state.routeSpeed) * 100)) });
  range.setAttribute('aria-label', 'Red line animation speed');
  const label = el('output', { className: 'speed-label', htmlFor: 'speed-range' });
  const msg = el('p', { className: 'form-note', role: 'status' });
  const dot = el('span', { className: 'speed-dot' });
  const lane = el('div', { className: 'speed-lane', 'aria-hidden': 'true' }, dot);
  const reset = el('button', { type: 'button', className: 'btn btn-secondary btn-sm' }, 'Back to normal');
  const turtle = el('span', { className: 'speed-end', 'aria-hidden': 'true' }, '\u{1F422}');
  const hare = el('span', { className: 'speed-end', 'aria-hidden': 'true' }, '\u{1F407}');
  const current = () => posToSpeed(Number(range.value) / 100);
  const paint = () => {
    const s = current();
    label.textContent = speedLabel(s);
    range.style.setProperty('--pos', `${(Number(range.value) + 100) / 2}%`);
    dot.style.animationDuration = `${(2.4 / s).toFixed(2)}s`;
  };
  let timer = 0;
  const persist = () => {
    clearTimeout(timer);
    timer = setTimeout(async () => {
      msg.dataset.state = '';
      msg.textContent = 'Saving\u2026';
      try { await saveRouteSpeed(current()); msg.dataset.state = 'ok'; msg.textContent = 'Saved. New routes use this speed.'; }
      catch (err) { msg.dataset.state = 'error'; msg.textContent = err.message; }
    }, 350);
  };
  range.addEventListener('input', () => { paint(); persist(); });
  reset.addEventListener('click', () => { range.value = '0'; paint(); persist(); });
  paint();
  const form = el('div', { className: 'menu-form speed-form' },
    el('h3', {}, 'Red line speed'),
    el('p', { className: 'menu-help' }, 'Drag the circle. The middle is the speed visitors see now.'),
    label, lane,
    el('div', { className: 'speed-row' }, turtle, range, hare),
    msg, reset);
  return el('div', { className: 'menu-panel', hidden: true }, form);
}

const openMenus = new Set();
function closeMenus(except) {
  openMenus.forEach((m) => { if (m !== except) m.close(); });
}
document.addEventListener('click', (e) => { openMenus.forEach((m) => { if (!m.wrap.contains(e.target)) m.close(); }); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenus(); });

function withMenu(wrap, trigger, panel) {
  const menu = {
    wrap,
    close() { panel.hidden = true; trigger.setAttribute('aria-expanded', 'false'); },
    toggle() { const open = panel.hidden; closeMenus(menu); panel.hidden = !open; trigger.setAttribute('aria-expanded', String(open)); },
  };
  openMenus.add(menu);
  trigger.setAttribute('aria-haspopup', 'true');
  trigger.setAttribute('aria-expanded', 'false');
  return menu;
}

function renderHeader(slot) {
  openMenus.clear();
  slot.replaceChildren();
  if (state.admin) {
    // Full screen (admin): a drop-down to change the password the entrance TV uses
    if (onAppPage()) {
      const fsTrigger = el('button', { type: 'button', className: 'btn btn-secondary btn-sm header-btn' }, createIcon('maximize', { size: 18 }), el('span', { className: 'hb-label' }, 'Full screen'), createIcon('chevron-down', { size: 14 }));
      const fsPanel = passwordMenu({ title: 'Full-screen password', help: 'The password visitors\u2019 TV needs to start and leave full screen.', save: changeKioskPassword });
      const fsWrap = el('div', { className: 'header-menu' }, fsTrigger, fsPanel);
      const m = withMenu(fsWrap, fsTrigger, fsPanel);
      fsTrigger.addEventListener('click', m.toggle);
      slot.append(fsWrap);
    }
    // Red line speed: a small drop-down with a draggable circle
    if (onAppPage()) {
      const spTrigger = el('button', { type: 'button', className: 'btn btn-secondary btn-sm header-btn', 'aria-label': 'Red line speed' }, createIcon('route', { size: 18 }), el('span', { className: 'hb-label' }, 'Line speed'), createIcon('chevron-down', { size: 14 }));
      const spPanel = speedMenu();
      const spWrap = el('div', { className: 'header-menu' }, spTrigger, spPanel);
      const ms = withMenu(spWrap, spTrigger, spPanel);
      spTrigger.addEventListener('click', ms.toggle);
      slot.append(spWrap);
    }
    // Sign out + a drop-down to change the admin password
    const out = el('button', { type: 'button', className: 'btn btn-secondary btn-sm header-btn split-main' }, createIcon('logout', { size: 18 }), el('span', { className: 'hb-label' }, 'Sign out'));
    out.addEventListener('click', async () => {
      out.disabled = true;
      try {
        await logout();
        location.replace('index.html'); // back to the home page; "Back" will not reopen the admin view
      } catch {
        out.disabled = false;
        window.alert('Could not sign out. Check your connection and try again.');
      }
    });
    const caret = el('button', { type: 'button', className: 'btn btn-secondary btn-sm header-btn split-caret', 'aria-label': 'Account options' }, createIcon('chevron-down', { size: 14 }));
    const pwPanel = passwordMenu({ title: 'Admin password', help: 'Change the password used to sign in to admin mode.', save: changeAdminPassword });
    const outWrap = el('div', { className: 'header-menu split' }, out, caret, pwPanel);
    const m2 = withMenu(outWrap, caret, pwPanel);
    caret.addEventListener('click', m2.toggle);
    slot.append(el('span', { className: 'admin-badge' }, createIcon('lock', { size: 14 }), el('span', { className: 'badge-label' }, 'Admin mode')), outWrap);
  } else {
    if (onAppPage() && kioskAvailable()) {
      const fs = el('button', { type: 'button', className: 'btn btn-secondary btn-sm header-btn', id: 'kiosk-btn' }, createIcon('maximize', { size: 18 }), el('span', { className: 'hb-label' }, isKiosk() ? 'Leave full screen' : 'Full screen'));
      fs.addEventListener('click', () => (isKiosk() ? stopKiosk() : startKiosk()));
      slot.append(fs);
    }
    const btn = el('button', { type: 'button', className: 'btn btn-secondary btn-sm header-btn', id: 'admin-login-btn' }, createIcon('user', { size: 18 }), el('span', { className: 'hb-label' }, 'Admin login'));
    btn.addEventListener('click', openLogin);
    slot.append(btn);
  }
}

export async function initHeader() {
  const slot = document.getElementById('header-actions');
  if (!slot) return;
  renderHeader(slot);
  await bootstrap();
  renderHeader(slot);
  document.body.classList.toggle('is-admin', state.admin);
  window.addEventListener('animap:kiosk', () => renderHeader(slot));
  window.addEventListener('animap:data', () => {
    renderHeader(slot);
    document.body.classList.toggle('is-admin', state.admin);
  });
}

// ---------- Room editor (admin only, inside the 2D tab) ----------
// getRoom(id) -> the live room object; onChange() -> redraw after saving.
export function initRoomEditor({ svgRoot, getRoom }) {
  const panel = document.getElementById('room-editor');
  const toggle = document.getElementById('edit-mode-btn');
  if (!panel || !toggle) return;

  let editing = false;
  let selectedId = null;

  const name = panel.querySelector('#editor-name');
  const desc = panel.querySelector('#editor-desc');
  const unavailable = panel.querySelector('#editor-unavailable');
  const title = panel.querySelector('#editor-title');
  const msg = panel.querySelector('#editor-message');
  const fields = panel.querySelector('#editor-fields');
  const warning = document.getElementById('edit-warning');
  const warningOk = document.getElementById('edit-warning-ok');
  if (warningOk) warningOk.addEventListener('click', () => { warning.hidden = true; toggle.focus(); });

  const chips = panel.querySelector('#editor-legends');
  const legendWrap = panel.querySelector('#editor-legend-wrap');
  const current = panel.querySelector('#editor-current');
  let chosenLegend = ''; // '' = the room's normal colour

  function drawChips(room) {
    const normal = legendOf({ cat: room.cat }).id; // the colour this room has without any admin choice
    chips.replaceChildren();
    getLegends().forEach((l) => {
      const on = l.id === chosenLegend || (!chosenLegend && l.id === normal);
      const chip = el('button', { type: 'button', className: `legend-chip${on ? ' on' : ''}` });
      chip.setAttribute('role', 'radio');
      chip.setAttribute('aria-checked', String(on));
      const sw = el('span', { className: l.custom ? 'swatch' : `swatch cat-${l.id}` });
      if (l.custom) { sw.style.borderColor = l.color; sw.style.background = legendFill(l.color); }
      chip.append(sw, document.createTextNode(l.label));
      chip.addEventListener('click', () => { chosenLegend = l.id === normal ? '' : l.id; drawChips(room); });
      if (l.custom) {
        const del = el('span', { className: 'chip-del', title: `Delete the "${l.label}" legend`, textContent: '×' });
        del.addEventListener('click', async (ev) => {
          ev.stopPropagation();
          if (!window.confirm(`Delete the legend "${l.label}"? Rooms using it go back to their normal colour.`)) return;
          try { if (chosenLegend === l.id) chosenLegend = ''; await removeLegend(l.id); show(selectedId); } catch (err) { msg.dataset.state = 'error'; msg.textContent = err.message; }
        });
        chip.append(del);
      }
      chips.appendChild(chip);
    });
  }

  function show(id) {
    const room = getRoom(id);
    if (!room) return;
    selectedId = id;
    const lg = legendOf(room);
    title.textContent = room.name;
    current.textContent = `${room.floorLabel ? room.floorLabel + ' · ' : ''}${room.code ? room.code + ' · ' : ''}${lg.label}${room.unavailable ? ' · Unavailable' : ''}`;
    name.value = room.name;
    desc.value = room.code || '';
    desc.placeholder = room.defaultCode || 'Room number';
    unavailable.checked = !!room.unavailable;
    const isBox = room.width !== undefined; // icon-only markers have no colour to change
    legendWrap.hidden = !isBox;
    chosenLegend = room.legendId || '';
    if (isBox) drawChips(room);
    fields.disabled = false;
    panel.hidden = false;
    panel.scrollIntoView({ block: 'nearest' });
    svgRoot.querySelectorAll('.room.selected').forEach((n) => n.classList.remove('selected'));
    const node = svgRoot.querySelector(`.room[data-room-id="${id}"]`);
    if (node) node.classList.add('selected');
  }

  panel.querySelector('#new-legend-add').addEventListener('click', async () => {
    const label = panel.querySelector('#new-legend-name');
    const color = panel.querySelector('#new-legend-color');
    if (!label.value.trim()) { msg.dataset.state = 'error'; msg.textContent = 'Give the new legend a name first.'; return; }
    msg.dataset.state = 'ok';
    msg.textContent = 'Adding legend…';
    try {
      const id = await addLegend(label.value.trim(), color.value);
      chosenLegend = id; // use it for this room straight away
      label.value = '';
      show(selectedId);
      chosenLegend = id;
      drawChips(getRoom(selectedId));
      msg.textContent = 'Legend added and picked. Press Save to colour this room with it.';
    } catch (err) {
      msg.dataset.state = 'error';
      msg.textContent = err.message;
    }
  });

  toggle.addEventListener('click', () => {
    editing = !editing;
    toggle.setAttribute('aria-pressed', String(editing));
    svgRoot.classList.toggle('editing', editing);
    const label = document.getElementById('edit-mode-label');
    if (label) label.textContent = editing ? 'Done editing' : 'Edit rooms';
    const hint = document.getElementById('edit-hint');
    if (hint) hint.hidden = !editing;
    if (editing) {
      selectedId = null;
      title.textContent = 'Click a room on the map';
      current.textContent = '';
      fields.disabled = true;
      msg.textContent = '';
      panel.hidden = false;
      if (warning) { warning.hidden = false; warningOk.focus(); }
    } else {
      panel.hidden = true;
      if (warning) warning.hidden = true;
      svgRoot.querySelectorAll('.room.selected').forEach((n) => n.classList.remove('selected'));
    }
  });

  // Signed out or the session ran out: leave edit mode.
  window.addEventListener('animap:data', () => { if (editing && !state.admin) toggle.click(); });

  // The map captures the pointer while you press on it, which makes the browser report the click as
  // happening on the whole map. So find the room under the pointer ourselves, and ignore drags.
  let downAt = null;
  svgRoot.addEventListener('pointerdown', (e) => { downAt = { x: e.clientX, y: e.clientY }; }, true);
  window.addEventListener('animap:viewmode', (e) => { if (e.detail.mode === '3d' && editing) toggle.click(); }); // editing is a 2D-only job

  svgRoot.addEventListener('click', (event) => {
    if (!editing || !state.admin) return;
    if (downAt && Math.hypot(event.clientX - downAt.x, event.clientY - downAt.y) > 6) return; // that was a drag
    let node = event.target.closest && event.target.closest('.room[data-room-id]');
    if (!node) {
      const under = document.elementFromPoint(event.clientX, event.clientY);
      node = under && under.closest ? under.closest('.room[data-room-id]') : null;
    }
    if (node && svgRoot.contains(node)) show(node.dataset.roomId);
  });
  window.addEventListener('animap:floor-drawn', () => {
    if (editing && selectedId) {
      const node = svgRoot.querySelector(`.room[data-room-id="${selectedId}"]`);
      if (node) node.classList.add('selected');
    }
  });

  async function run(action, okText) {
    msg.dataset.state = 'ok';
    msg.textContent = 'Saving…';
    try {
      await action();
      msg.textContent = okText;
      show(selectedId);
      msg.textContent = okText;
    } catch (err) {
      msg.dataset.state = 'error';
      msg.textContent = err.message;
    }
  }

  panel.querySelector('#editor-save').addEventListener('click', () =>
    run(() => saveRoom(selectedId, { name: name.value, description: desc.value, unavailable: unavailable.checked, legend: chosenLegend }), 'Saved.'));
  panel.querySelector('#editor-reset').addEventListener('click', () => run(() => resetRoom(selectedId), 'Reset to the original.'));
  panel.querySelector('#editor-close').addEventListener('click', () => { panel.hidden = true; });
}