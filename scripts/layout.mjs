// Layout audit: rooms must not overlap each other or any corridor, and should touch their corridor without a stub line.
import { floors } from '../scripts/campus-data.js';
const verbose = process.argv.includes('-v');
let problems = 0;
const report = (...a) => { problems++; console.log(...a); };
for (const floor of Object.values(floors)) {
  const hw = floor.hallWidth / 2;
  const pts = Object.fromEntries(floor.waypoints.map((w) => [w.id, w]));
  const bars = floor.waypointEdges.filter((e) => !e[6] || true).map(([a, b, , curve, w]) => {
    const A = pts[a], B = pts[b];
    return { A, B, curve, minX: Math.min(A.x, B.x) - hw, maxX: Math.max(A.x, B.x) + hw, minY: Math.min(A.y, B.y) - hw, maxY: Math.max(A.y, B.y) + hw };
  });
  const rect = (r) => ({ id: r.id, name: r.name, x1: r.x - r.width / 2, x2: r.x + r.width / 2, y1: r.y - r.height / 2, y2: r.y + r.height / 2 });
  const rooms = floor.rooms.filter((r) => !r.icon).map(rect);
  const icons = [...floor.rooms.filter((r) => r.icon), ...floor.connectors].map((r) => ({ ...rect({ ...r, width: 32, height: 32 }) }));
  // room vs room
  for (let i = 0; i < rooms.length; i++) for (let j = i + 1; j < rooms.length; j++) {
    const a = rooms[i], b = rooms[j];
    const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1), oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
    if (ox > 0.5 && oy > 0.5) report(`[${floor.id}] ROOM OVERLAP ${a.name} x ${b.name} (${ox.toFixed(1)} x ${oy.toFixed(1)})`);
  }
  // room vs corridor (distance from room rect to the corridor centre line, must be >= hw)
  for (const r of rooms) {
    for (const bar of bars) {
      if (bar.curve) continue;
      const A = bar.A, B = bar.B;
      const ox = Math.min(r.x2, bar.maxX) - Math.max(r.x1, bar.minX), oy = Math.min(r.y2, bar.maxY) - Math.max(r.y1, bar.minY);
      if (ox > 1 && oy > 1) report(`[${floor.id}] ROOM ON PATH ${r.name} (${ox.toFixed(1)} x ${oy.toFixed(1)}) near ${Math.round(A.x)},${Math.round(A.y)}->${Math.round(B.x)},${Math.round(B.y)}`);
    }
  }
  // stubs
  floor.rooms.forEach((r) => {
    if (r.icon) return;
    const hall = pts[r.connectsTo] || floor.waypoints.find((w) => w.id === r.connectsTo);
    if (!hall) return;
    const gap = Math.hypot(r.doorX - hall.x, r.doorY - hall.y);
    if (gap > hw + 2) report(`[${floor.id}] STUB ${r.name}: door is ${gap.toFixed(1)} from the path centre (flush = ${hw})`);
  });
  // round markers: touch their walkway (no connecting line) and never sit on a room or each other
  [...floor.rooms.filter((r) => r.icon), ...floor.connectors].forEach((ic) => {
    if (ic.noStub) return;
    const gap = Math.hypot(ic.x - ic.hallX, ic.y - ic.hallY);
    if (gap > hw + 16 + 2) report(`[${floor.id}] ICON LINE ${ic.name} (${ic.id}): ${gap.toFixed(1)} from the path centre (touching = ${hw + 16})`);
  });
  for (let i = 0; i < icons.length; i++) for (let j = i + 1; j < icons.length; j++) {
    const a = icons[i], b = icons[j];
    const ox = Math.min(a.x2, b.x2) - Math.max(a.x1, b.x1), oy = Math.min(a.y2, b.y2) - Math.max(a.y1, b.y1);
    if (ox > 2 && oy > 2) report(`[${floor.id}] ICON OVERLAP ${a.name} x ${b.name}`);
  }
  for (const ic of icons) for (const r of rooms) {
    const ox = Math.min(ic.x2, r.x2) - Math.max(ic.x1, r.x1), oy = Math.min(ic.y2, r.y2) - Math.max(ic.y1, r.y1);
    if (ox > 2 && oy > 2 && !/cafeteria|chapel|learning resource/i.test(r.name)) report(`[${floor.id}] ICON ON ROOM ${ic.name} on ${r.name}`);
  }
  // icons on rooms
  for (const ic of icons) for (const r of rooms) {
    const ox = Math.min(ic.x2, r.x2) - Math.max(ic.x1, r.x1), oy = Math.min(ic.y2, r.y2) - Math.max(ic.y1, r.y1);
    if (ox > 4 && oy > 4 && verbose) console.log(`[${floor.id}] note: icon ${ic.name} sits on room ${r.name}`);
  }
}
console.log(problems ? `${problems} layout problem(s)` : 'layout OK');