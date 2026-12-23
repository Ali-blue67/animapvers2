// Digital logbook + accuracy question.
//
// One "task" = one visitor going from a starting place to a destination:
//   beginTask()   - the visitor starts typing in the From box        -> Task Initiation time
//   routeShown()  - the red line is drawn for From -> To              -> remembers the two places
//   markArrived() - the red line has reached the room                 -> the Yes / No question appears
//   answer()      - the visitor taps Yes or No                        -> Task Completion time (and Accuracy)
//
// The finished record goes into a small queue kept on the device, then to the Worker (/api/log),
// which passes it to the Google Sheet. Keeping a queue means nothing is lost if the Wi-Fi drops.

import { createIcon } from './icons.js';
import { state } from './api.js';

const QUEUE_KEY = 'pathfinder-logbook-queue-v1';
const UNDO_MS = 5000; // the visitor can change a mis-tapped answer for 5 seconds
const UNDO_ARMS_MS = 700; // ...but Undo only becomes tappable after 0.7 s, so a double tap cannot undo by accident
const RETRY_MS = 60000; // if sending fails, try again every minute
const MAX_QUEUE = 500;

let task = null; // { start, from, to, arrived, answer, done }
let activeEl = null; // the prompt currently on screen (it is rebuilt whenever the route card is redrawn)
let layoutHook = () => {};
let tick = 0;
let retryTimer = 0;
let flushing = false;

export function setLayoutHook(fn) {
  layoutHook = typeof fn === 'function' ? fn : () => {};
}

// ---------- the task ----------
const freshTask = () => ({ start: Date.now(), from: null, to: null, arrived: false, answer: null, done: false });

/** The visitor started typing the starting place. Only the FIRST time counts for a task. */
export function beginTask() {
  if (!task || task.done) task = freshTask();
}

/** After an answer, choosing a new destination starts the next task, even without retyping From. */
export function beginNextTask() {
  if (task && task.done) task = freshTask();
}

/** A route was drawn. Remembers what the visitor chose. */
export function routeShown(fromName, toName) {
  // Already answered and the same trip is only redrawn (e.g. Stairs -> Elevator): do not ask twice.
  if (task && task.done && task.from === fromName && task.to === toName) return;
  if (!task || task.done) task = freshTask(); // e.g. they changed only the destination after finishing
  task.from = fromName;
  task.to = toName;
  task.arrived = false;
  task.answer = null;
  clearTimeout(tick);
  activeEl = null;
}

/** The red line touched the destination: from now on the question is shown. */
export function markArrived() {
  if (task && task.from && !task.arrived) task.arrived = true;
}

export function questionIsOpen() {
  return !!(task && task.arrived);
}

/** "Navigate again" (or the page closing): send anything still waiting, forget the task. */
export function endTask() {
  clearTimeout(tick);
  activeEl = null;
  task = null;
  flushQueue({ force: true });
}

// ---------- the queue (saved in the browser so a lost connection loses nothing) ----------
let memoryQueue = null; // used only when the browser refuses to store anything
function readQueue() {
  if (memoryQueue) return memoryQueue;
  try {
    const q = JSON.parse(localStorage.getItem(QUEUE_KEY) || '[]');
    return Array.isArray(q) ? q : [];
  } catch {
    return [];
  }
}
function writeQueue(q) {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(q.slice(-MAX_QUEUE)));
    memoryQueue = null;
  } catch {
    memoryQueue = q.slice(-MAX_QUEUE); // storage blocked: keep the records while the page is open
  }
}
const newId = () =>
  (window.crypto && crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`);

async function sendOne(item) {
  const { holdUntil, ...record } = item;
  try {
    const res = await fetch('/api/log', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'animap' },
      body: JSON.stringify({ ...record, sentAt: Date.now() }),
      keepalive: true, // lets the request finish even while the page is closing
    });
    if (res.ok) return 'ok';
    if (res.status === 400) return 'drop'; // the server says this record can never be valid: do not retry forever
    return 'retry';
  } catch {
    return 'retry';
  }
}

/** Sends every record that is ready. force = also the ones still inside their 5-second undo window. */
export async function flushQueue({ force = false } = {}) {
  if (flushing) return;
  flushing = true;
  try {
    const due = readQueue().filter((i) => force || i.holdUntil <= Date.now());
    for (const item of due) {
      const result = await sendOne(item);
      if (result === 'retry') break; // keep it, and try again later
      writeQueue(readQueue().filter((i) => i.id !== item.id));
    }
  } finally {
    flushing = false;
  }
  clearTimeout(retryTimer);
  if (readQueue().length) retryTimer = setTimeout(() => flushQueue(), RETRY_MS);
}

window.addEventListener('online', () => flushQueue({ force: true }));
window.addEventListener('pagehide', () => flushQueue({ force: true }));
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') flushQueue({ force: true });
});
flushQueue({ force: true }); // anything left over from an earlier visit

// ---------- answering ----------
function answer(value) {
  if (!task || !task.arrived || task.answer) return;
  const endMs = Date.now();
  const record = {
    id: newId(),
    from: task.from,
    to: task.to,
    startMs: task.start,
    endMs,
    accuracy: value,
    holdUntil: endMs + UNDO_MS,
  };
  const isTest = state.admin === true; // an admin trying the site is not a respondent: nothing is saved
  task.answer = { value, id: record.id, endMs, test: isTest };
  task.done = true;
  if (!isTest) {
    writeQueue([...readQueue(), record]);
    setTimeout(() => flushQueue(), UNDO_MS + 100);
  }
  paint();
  clearTimeout(tick);
  tick = setTimeout(paint, UNDO_MS + 150); // the undo window ended: show the final thank-you
}

function undo() {
  if (!task || !task.answer) return;
  const { id, test } = task.answer;
  if (!test && !readQueue().some((i) => i.id === id)) { paint(); return; } // already sent: too late to change
  writeQueue(readQueue().filter((i) => i.id !== id));
  task.answer = null;
  task.done = false;
  clearTimeout(tick);
  paint();
}

// ---------- the little card ----------
function button(kind, label, iconName, aria) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = `acc-btn acc-${kind}`;
  b.setAttribute('aria-label', aria);
  b.append(createIcon(iconName, { size: 18 }), label);
  return b;
}

function paint() {
  const el = activeEl;
  if (!el || !task) return;
  el.replaceChildren();
  const a = task.answer;

  if (!a) {
    const ask = document.createElement('div');
    ask.className = 'acc-ask';
    const title = document.createElement('p');
    title.className = 'acc-title';
    title.textContent = 'You have arrived. Is the destination accurate?';
    ask.append(title);

    const row = document.createElement('div');
    row.className = 'acc-row';
    const yes = button('yes', 'Yes', 'check', 'Yes, the destination is accurate');
    const no = button('no', 'No', 'x', 'No, the destination is not accurate');
    yes.addEventListener('click', () => answer('Yes'));
    no.addEventListener('click', () => answer('No'));
    row.append(yes, no);
    el.append(ask, row);
    el.dataset.state = 'ask';
  } else {
    const waiting = Date.now() - a.endMs < UNDO_MS && (a.test || readQueue().some((i) => i.id === a.id));
    const msg = document.createElement('p');
    msg.className = 'acc-thanks';
    msg.setAttribute('role', 'status');
    msg.textContent = a.test
      ? `Test answer "${a.value}" (admin, not saved). Press Navigate again for the next task.`
      : waiting
        ? `You answered ${a.value}.`
        : `Thank you! Your answer (${a.value}) was saved. Press Navigate again for the next task.`;
    el.append(msg);
    if (waiting && !a.test) {
      const undoBtn = document.createElement('button');
      undoBtn.type = 'button';
      undoBtn.className = 'acc-undo';
      undoBtn.textContent = 'Undo';
      undoBtn.disabled = Date.now() - a.endMs < UNDO_ARMS_MS;
      if (undoBtn.disabled) setTimeout(() => { undoBtn.disabled = false; }, UNDO_ARMS_MS - (Date.now() - a.endMs));
      undoBtn.addEventListener('click', undo);
      const bar = document.createElement('span');
      bar.className = 'acc-bar';
      bar.style.animationDuration = `${UNDO_MS}ms`;
      bar.style.animationDelay = `-${Date.now() - a.endMs}ms`;
      el.append(undoBtn, bar);
    }
    el.dataset.state = waiting ? 'undo' : 'done';
  }
  layoutHook();
}

/** The element the route card shows after arrival, or null before the red line has reached the room. */
export function buildPrompt() {
  if (!questionIsOpen()) return null;
  const el = document.createElement('section');
  el.className = 'accuracy';
  el.setAttribute('aria-label', 'Destination accuracy');
  activeEl = el;
  paint();
  return el;
}
