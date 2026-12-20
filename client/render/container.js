// Opening and closing a searched container. The container GLBs carry their doors,
// lids and drawers as nodes with `extras.open = { kind, axis, amount }`, origin
// on the hinge (scripts/import-meshy.mjs), which GLTFLoader hands us as userData.
// Nodes named `inside*` are the plain interior; nobody can see it while the
// container is shut, so it is not drawn until it starts to open.

const OPEN_TIME = 0.5; // s

// Make `group` (from makeContainer) openable. The GLB may still be loading, so
// the parts are looked up when the model lands and the state applied then.
export function initContainer(group) {
  const u = group.userData;
  u.openK = 0;       // 0 shut .. 1 open, as drawn
  u.openTarget = 0;
  u.onModel = () => {
    u.parts = [];
    u.insides = [];
    group.traverse((o) => {
      if (o.userData.open) u.parts.push({ node: o, ...o.userData.open, rest: o[prop(o.userData.open)][o.userData.open.axis] });
      if (o.name.startsWith('inside')) u.insides.push(o);
    });
    pose(group);
  };
  u.onModel();
  return group;
}

const prop = (open) => (open.kind === 'slide' ? 'position' : 'rotation');

function pose(group) {
  const { parts, insides, openK } = group.userData;
  const k = openK * openK * (3 - 2 * openK); // ease in and out
  for (const p of parts) p.node[prop(p)][p.axis] = p.rest + p.amount * k;
  for (const o of insides) o.visible = openK > 0;
}

// `instant`: the world we just joined already had it open.
export function setContainerOpen(group, open, instant = false) {
  const u = group.userData;
  u.openTarget = open ? 1 : 0;
  if (instant) { u.openK = u.openTarget; pose(group); }
}

// Advance the animation. Returns true while still moving.
export function tickContainer(group, dt) {
  const u = group.userData;
  if (u.openK === u.openTarget) return false;
  const step = dt / OPEN_TIME;
  u.openK = u.openTarget > u.openK ? Math.min(1, u.openK + step) : Math.max(0, u.openK - step);
  pose(group);
  return u.openK !== u.openTarget;
}
