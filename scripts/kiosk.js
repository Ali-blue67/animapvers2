// Full-screen "kiosk" mode for the entrance TV (app page only).
// Starting AND leaving it needs the full-screen password, so visitors never see the address bar
// and cannot copy the link. The password is checked by the Worker (api.js), never stored here.
import { verifyKioskPassword } from './api.js';

const KEY = 'animap_kiosk';
const root = document.documentElement;

const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  kids.forEach((k) => node.append(k));
  return node;
};

const remembered = () => { try { return sessionStorage.getItem(KEY) === '1'; } catch { return false; } };
const remember = (on) => { try { on ? sessionStorage.setItem(KEY, '1') : sessionStorage.removeItem(KEY); } catch { /* private mode */ } };
const notify = () => window.dispatchEvent(new CustomEvent('animap:kiosk'));

export const isKiosk = () => root.classList.contains('kiosk');
export const kioskAvailable = () => !!(root.requestFullscreen || root.webkitRequestFullscreen);

function goFullscreen() {
  const fn = root.requestFullscreen || root.webkitRequestFullscreen;
  if (!fn) return Promise.resolve();
  return Promise.resolve(fn.call(root, { navigationUI: 'hide' })).catch(() => {});
}
function leaveFullscreen() {
  const fn = document.exitFullscreen || document.webkitExitFullscreen;
  if (fn && (document.fullscreenElement || document.webkitFullscreenElement)) return Promise.resolve(fn.call(document)).catch(() => {});
  return Promise.resolve();
}

function setKiosk(on) {
  root.classList.toggle('kiosk', on);
  remember(on);
  notify();
}

// ---------- password dialog (used to start and to leave) ----------
let dialog;
let mode = 'enter';
let form;
let heading;
let lead;
let input;
let error;
let submit;

function buildDialog() {
  input = el('input', { type: 'password', id: 'kiosk-password', autocomplete: 'off', required: true, maxLength: 200 });
  error = el('p', { className: 'form-error', role: 'alert' });
  submit = el('button', { type: 'submit', className: 'btn btn-primary' }, 'Continue');
  const cancel = el('button', { type: 'button', className: 'btn btn-ghost' }, 'Cancel');
  heading = el('h2', { id: 'kiosk-title' });
  lead = el('p', { className: 'login-lead' });
  form = el('form', { className: 'login-form', method: 'dialog' },
    heading, lead, el('label', { htmlFor: 'kiosk-password' }, 'Full-screen password'), input, error,
    el('div', { className: 'login-actions' }, cancel, submit));
  dialog = el('dialog', { className: 'login-dialog' }, form);
  dialog.setAttribute('aria-labelledby', 'kiosk-title');
  document.body.appendChild(dialog);
  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', onSubmit);
}

async function onSubmit(e) {
  e.preventDefault();
  error.textContent = '';
  submit.disabled = true;
  try {
    await verifyKioskPassword(input.value);
    input.value = '';
    dialog.close();
    if (mode === 'enter') {
      setKiosk(true);
      await goFullscreen();
    } else {
      setKiosk(false);
      hideLock();
      await leaveFullscreen();
    }
  } catch (err) {
    error.textContent = err.message === 'Failed to fetch' ? 'Cannot reach the server.' : err.message;
  } finally {
    submit.disabled = false;
  }
}

function askPassword(which) {
  if (!dialog) buildDialog();
  mode = which;
  heading.textContent = which === 'enter' ? 'Start full screen' : 'Leave full screen';
  lead.textContent = which === 'enter' ? 'Enter the full-screen password to hide the address bar.' : 'Enter the full-screen password to leave.';
  error.textContent = '';
  input.value = '';
  dialog.showModal();
  input.focus();
}

export const startKiosk = () => askPassword('enter');
export const stopKiosk = () => askPassword('exit');

// ---------- lock screen: shown if full screen ends without the password (Esc, reload) ----------
let lock;
function buildLock() {
  const pw = el('input', { type: 'password', id: 'kiosk-lock-password', autocomplete: 'off', maxLength: 200, placeholder: 'Password', 'aria-label': 'Full-screen password' });
  const msg = el('p', { className: 'form-error', role: 'alert' });
  const back = el('button', { type: 'button', className: 'btn btn-primary' }, 'Return to full screen');
  const unlock = el('button', { type: 'submit', className: 'btn btn-secondary' }, 'Leave full screen');
  const f = el('form', { className: 'kiosk-lock-form' },
    el('h2', {}, 'Full screen is locked'),
    el('p', {}, 'Return to full screen, or enter the password to leave it.'),
    back, pw, msg, unlock);
  lock = el('div', { className: 'kiosk-lock', role: 'alertdialog', hidden: true }, f);
  lock.setAttribute('aria-modal', 'true');
  document.body.appendChild(lock);
  back.addEventListener('click', async () => { await goFullscreen(); });
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    msg.textContent = '';
    try {
      await verifyKioskPassword(pw.value);
      pw.value = '';
      setKiosk(false);
      hideLock();
      await leaveFullscreen();
    } catch (err) {
      msg.textContent = err.message === 'Failed to fetch' ? 'Cannot reach the server.' : err.message;
    }
  });
}
function showLock() { if (!lock) buildLock(); lock.hidden = false; }
function hideLock() { if (lock) lock.hidden = true; }

const inFullscreen = () => !!(document.fullscreenElement || document.webkitFullscreenElement);

function onFullscreenChange() {
  if (!isKiosk()) return;
  if (inFullscreen()) hideLock();
  else showLock(); // Esc or the browser ended it: the page stays covered until the password is entered
}
document.addEventListener('fullscreenchange', onFullscreenChange);
document.addEventListener('webkitfullscreenchange', onFullscreenChange);

// On the entrance TV the logo must not be a way out of the locked screen.
document.addEventListener('click', (event) => {
  if (isKiosk() && event.target.closest && event.target.closest('a.brand')) event.preventDefault();
});

// A reload leaves full screen (browsers require a tap to re-enter), so remember and lock.
if (remembered() && document.body.classList.contains('app')) {
  root.classList.add('kiosk');
  const showWhenReady = () => { showLock(); notify(); };
  if (document.body) showWhenReady(); else document.addEventListener('DOMContentLoaded', showWhenReady);
}
