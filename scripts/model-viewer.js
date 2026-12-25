import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { floorLevels } from './campus-data.js';
import { createIcon } from './icons.js';
import { state, modelUrlFor, uploadModel, deleteModel } from './api.js';

const container = document.getElementById('model-canvas-container');
const statusEl = document.getElementById('model-status');
const levelListEl = document.getElementById('model-level-switcher');
const levelNameEl = document.getElementById('model-level-name');
const resetBtn = document.getElementById('model-reset-btn');
const rotateBtn = document.getElementById('model-rotate-btn');

const HINT = 'Drag to rotate \u00b7 pinch or scroll to zoom \u00b7 two fingers to pan';

const scene = new THREE.Scene();

const camera = new THREE.PerspectiveCamera(50, container.clientWidth / container.clientHeight, 0.01, 1000);
camera.position.set(3, 3, 3);

// alpha:true + a fully transparent clear colour lets the page behind
// the canvas show through, so the model sits on the card's own white.
let renderer;
try {
  renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
} catch (err) {
  statusEl.textContent = 'This device cannot show 3D. The 2D map still works.';
  if (window.finishLoading) window.finishLoading();
  throw err;
}
renderer.setClearColor(0x000000, 0);
renderer.setSize(container.clientWidth, container.clientHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
container.appendChild(renderer.domElement);

const canvas = renderer.domElement;
canvas.style.touchAction = 'none'; // let OrbitControls own touch gestures instead of the page scrolling
canvas.tabIndex = 0;
canvas.setAttribute('role', 'img');
canvas.setAttribute('aria-label', '3D model of the selected level. Arrow keys pan, drag rotates, scroll or pinch zooms.');

scene.add(new THREE.AmbientLight(0xffffff, 0.8));

const keyLight = new THREE.DirectionalLight(0xffffff, 1.1);
keyLight.position.set(5, 10, 7);
scene.add(keyLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
fillLight.position.set(-5, 2, -5);
scene.add(fillLight);

// OrbitControls handles mouse and touch out of the box (one finger
// rotates, pinch zooms, two fingers pan); this adds keyboard panning.
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true;
controls.dampingFactor = 0.06;
controls.listenToKeyEvents(canvas);
controls.zoomToCursor = true; // zoom toward the mouse pointer, or the middle of a pinch

// ---------- Zooming in close ----------
// The camera zooms toward a pivot point. After panning, that pivot can hang in empty air, and the zoom
// slows to a stop in front of it. So just before every zoom we move the pivot to the depth of whatever
// is under the pointer. It stays on the line of sight, so the picture does not jump.
const raycaster = new THREE.Raycaster();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

function pivotToPoint(clientX, clientY) {
  if (!currentModel) return;
  const r = canvas.getBoundingClientRect();
  if (!r.width || !r.height) return;
  camera.updateMatrixWorld();
  raycaster.setFromCamera({ x: ((clientX - r.left) / r.width) * 2 - 1, y: 1 - ((clientY - r.top) / r.height) * 2 }, camera);
  const hit = raycaster.intersectObject(currentModel, true)[0];
  const point = hit ? hit.point : raycaster.ray.intersectPlane(groundPlane, new THREE.Vector3());
  if (!point) return; // pointing at the sky
  const forward = camera.getWorldDirection(new THREE.Vector3());
  const depth = point.clone().sub(camera.position).dot(forward);
  if (depth > 0) controls.target.copy(camera.position).addScaledVector(forward, Math.max(depth, controls.minDistance));
}

// These run before the camera controls (capture phase on the parent element).
container.addEventListener('wheel', (event) => {
  if (event.target !== canvas) return;
  controls.zoomSpeed = 2; // one notch of the mouse wheel moves a useful amount
  pivotToPoint(event.clientX, event.clientY);
}, { capture: true, passive: true });

const fingers = new Map();
container.addEventListener('pointerdown', (event) => {
  if (event.target !== canvas) return;
  controls.zoomSpeed = event.pointerType === 'touch' ? 1.3 : 2;
  if (event.pointerType !== 'touch') return;
  if (event.isPrimary) fingers.clear();
  fingers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (fingers.size === 2) {
    const [a, b] = [...fingers.values()];
    pivotToPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
  }
}, { capture: true });
['pointerup', 'pointercancel'].forEach((type) => window.addEventListener(type, (event) => fingers.delete(event.pointerId)));

const loader = new GLTFLoader();
let currentModel = null;
let isFirstLoad = true;
let loadToken = 0; // ignores a slow load that finishes after a newer one was requested
let emptyEl = null;
let currentLevelId = null;
let currentUrl = null;

function frameCameraToObject(object) {
  const box = new THREE.Box3().setFromObject(object);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  const maxDimension = Math.max(size.x, size.y, size.z) || 1;
  const fov = (camera.fov * Math.PI) / 180;
  // A tall, narrow screen needs the camera further back, or the sides of the model are cut off.
  const narrow = Math.min(1, camera.aspect || 1);
  const distance = ((maxDimension / (2 * Math.tan(fov / 2))) * 1.8) / Math.max(0.55, narrow);

  camera.position.set(center.x + distance * 0.6, center.y + distance * 0.5, center.z + distance * 0.6);
  camera.near = maxDimension / 1000; // small, so walls are not sliced away when very close
  camera.far = maxDimension * 100;
  controls.minDistance = maxDimension * 0.03; // closest zoom: a single room label fills the screen
  groundPlane.constant = -box.min.y;
  camera.updateProjectionMatrix();

  controls.target.copy(center);
  controls.update();
}

// Keeps lettering painted on the model readable when seen at an angle.
function sharpenTextures(object) {
  const level = renderer.capabilities.getMaxAnisotropy();
  object.traverse((child) => {
    [].concat(child.material || []).forEach((m) => { if (m.map) m.map.anisotropy = level; });
  });
}

function disposeObject(object) {
  object.traverse((child) => {
    if (child.geometry) child.geometry.dispose();
    if (child.material) {
      const materials = Array.isArray(child.material) ? child.material : [child.material];
      materials.forEach((m) => m.dispose());
    }
  });
}

function removeCurrentModel() {
  if (!currentModel) return;
  scene.remove(currentModel);
  disposeObject(currentModel);
  currentModel = null;
}

function hideEmpty() {
  if (emptyEl) emptyEl.remove();
  emptyEl = null;
}

function showEmpty(level) {
  hideEmpty();
  const icon = document.createElement('span');
  icon.className = 'empty-icon';
  icon.appendChild(createIcon('cube', { size: 26 }));

  const title = document.createElement('h3');
  title.textContent = `${level.label} isn\u2019t available in 3D yet`;

  const body = document.createElement('p');
  body.textContent = 'Try another level, or use 2D navigation to find your way.';

  emptyEl = document.createElement('div');
  emptyEl.className = 'model-empty';
  emptyEl.append(icon, title, body);
  container.appendChild(emptyEl);
}

// One .glb per level. An admin-uploaded model wins; otherwise models/<levelId>.glb is used.
const modelPathFor = (levelId) => modelUrlFor(levelId);

function finishFirstLoad() {
  if (isFirstLoad && window.finishLoading) window.finishLoading();
  isFirstLoad = false;
}

function loadLevel(levelId) {
  const level = floorLevels.find((l) => l.id === levelId);
  if (!level) return;

  const token = ++loadToken;
  currentLevelId = levelId;
  currentUrl = modelPathFor(levelId);
  levelNameEl.textContent = level.label;
  syncAdminPanel();
  const active = levelListEl.querySelector(`[data-level-id="${levelId}"]`);
  if (active) levelListEl.scrollLeft = active.offsetLeft - (levelListEl.clientWidth - active.offsetWidth) / 2;
  statusEl.textContent = `Loading ${level.label}\u2026`;
  levelListEl.querySelectorAll('button').forEach((btn) => {
    btn.setAttribute('aria-pressed', String(btn.dataset.levelId === levelId));
  });

  loader.load(
    currentUrl,
    (gltf) => {
      if (token !== loadToken) return;
      removeCurrentModel();
      hideEmpty();
      currentModel = gltf.scene;
      scene.add(currentModel);
      sharpenTextures(currentModel);
      frameCameraToObject(currentModel);
      statusEl.textContent = HINT;
      finishFirstLoad();
    },
    (event) => {
      if (token === loadToken && isFirstLoad && event.lengthComputable && window.setLoadingProgress) {
        window.setLoadingProgress((event.loaded / event.total) * 100);
      }
    },
    (error) => {
      if (token !== loadToken) return;
      console.error(`Could not load ${modelPathFor(levelId)}:`, error);
      removeCurrentModel(); // never leave the previous level showing under a new label
      showEmpty(level);
      statusEl.textContent = `No 3D model for ${level.label} yet.`;
      finishFirstLoad();
    }
  );
}

floorLevels.forEach((level) => {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = level.label;
  button.dataset.levelId = level.id;
  button.setAttribute('aria-pressed', 'false');
  button.addEventListener('click', () => loadLevel(level.id));
  levelListEl.appendChild(button);
});

// ---------- Overlay controls ----------
resetBtn.addEventListener('click', () => { if (currentModel) frameCameraToObject(currentModel); });
rotateBtn.addEventListener('click', () => {
  controls.autoRotate = !controls.autoRotate;
  controls.autoRotateSpeed = 0.45; // a slow, calm turn
  rotateBtn.setAttribute('aria-pressed', String(controls.autoRotate));
});

// ---------- Admin: replace the model of the level that is showing ----------
const adminPanel = document.getElementById('model-admin');
const fileInput = document.getElementById('model-file');
const uploadBtn = document.getElementById('model-upload-btn');
const removeBtn = document.getElementById('model-remove-btn');
const adminMsg = document.getElementById('model-admin-msg');
const adminLevel = document.getElementById('model-admin-level');
const MAX_MODEL_BYTES = 40 * 1024 * 1024;

function syncAdminPanel() {
  if (!adminPanel) return;
  const level = floorLevels.find((l) => l.id === currentLevelId);
  adminLevel.textContent = level ? level.label : '';
  removeBtn.disabled = !state.models[currentLevelId];
}

function adminSay(text, isError) {
  adminMsg.textContent = text;
  adminMsg.dataset.state = isError ? 'error' : 'ok';
}

if (adminPanel) {
  uploadBtn.addEventListener('click', async () => {
    const file = fileInput.files[0];
    if (!file) return adminSay('Choose a .glb file first.', true);
    if (!/\.glb$/i.test(file.name)) return adminSay('Only .glb files are accepted.', true);
    if (file.size > MAX_MODEL_BYTES) return adminSay('That file is over 40 MB.', true);
    uploadBtn.disabled = true;
    adminSay('Uploading\u2026', false);
    try {
      await uploadModel(currentLevelId, file);
      fileInput.value = '';
      adminSay('Model updated.', false);
    } catch (err) {
      adminSay(err.message, true);
    } finally {
      uploadBtn.disabled = false;
    }
  });

  removeBtn.addEventListener('click', async () => {
    try {
      await deleteModel(currentLevelId);
      adminSay('Uploaded model removed. Showing the built-in one.', false);
    } catch (err) {
      adminSay(err.message, true);
    }
  });
}

// When the server data changes (new upload, sign in), reload the model if its URL changed.
window.addEventListener('animap:data', () => {
  syncAdminPanel();
  if (started && currentLevelId && modelPathFor(currentLevelId) !== currentUrl) loadLevel(currentLevelId);
});

// Keep the canvas matched to its container (window resize, switching between 2D and 3D).
new ResizeObserver(() => {
  if (!container.clientWidth || !container.clientHeight) return; // hidden while the 2D map shows
  camera.aspect = container.clientWidth / container.clientHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(container.clientWidth, container.clientHeight);
}).observe(container);

function animate() {
  requestAnimationFrame(animate);
  if (!container.clientWidth) return; // do not draw (or drain a phone battery) while 2D is showing
  controls.update();
  renderer.render(scene, camera);
}
animate();

// The 3D view is hidden until the switch is flipped, so the first model loads then (always Upper Ground).
// Reaching the model costs nothing for visitors who only use 2D, but the page must not wait on it.
const HOME_LEVEL = 'ground';
let started = false;
window.addEventListener('animap:viewmode', (e) => {
  if (e.detail.mode !== '3d') return;
  started = true;
  controls.autoRotate = false;
  rotateBtn.setAttribute('aria-pressed', 'false');
  loadLevel(HOME_LEVEL);
});
// Nothing is waiting on a 3D model any more, so the loading screen can finish.
if (window.finishLoading) window.finishLoading();