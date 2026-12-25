// The scenes of the /survivors test tab. Each one sets up people, zombies and maybe a
// house, says what has to happen, and judges it. test/survivor.test.js runs the very
// same scenes headless, so what you watch on the page is what the tests guarantee.
//
//   setup(w, c)      place everything; `c` is the scene's scratch pad
//   step(w, c, dt)   optional, every tick: scripted players
//   judge(w, c, t)   'pass', or a string starting with 'fail: ', or null to go on

import { makeHuman, addToBelt } from './Survivor.js';
import { spawnZombie } from './Zombie.js';
import { gearList } from './survivorGear.js';
import { setOrder } from './survivorAI.js';
import { put } from './bench.js';
import { getItem } from '../shared/items.js';
import { dist } from './combat.js';

const person = (w, name, x, z, gear = {}, opts = {}) => {
  const h = makeHuman(w, { name, x, z, faction: true, ...opts });
  h.hp = h.maxHp;
  for (const [id, qty] of Object.entries(gear)) addToBelt(h, id, qty, getItem(id));
  h.wanderTimer = 99; // stands around until something happens
  w.groundEntity(h);
  return h;
};
// A stand-in player, walked by the scene through the real movement code.
const player = (w, x, z) => {
  const p = makeHuman(w, { name: 'You', x, z, faction: true });
  p.controller = 'scene';
  p.username = 'You';
  p.hp = p.maxHp = 1e6;
  w.groundEntity(p);
  return p;
};
const zombie = (w, x, z) => { const m = spawnZombie(w, null, x, z); w.groundEntity(m); return m; };
const walk = (p, x, z, sprint = false) => {
  const d = dist(p.x, p.z, x, z);
  p.input = d > 0.3 ? { x: x - p.x, z: z - p.z } : { x: 0, z: 0 };
  p.sprint = sprint;
  if (d > 0.3) p.yaw = Math.atan2(x - p.x, z - p.z);
  return d <= 0.3;
};
const stand = (p) => { p.input = { x: 0, z: 0 }; };
const facing = (h, t) => Math.abs(Math.atan2(Math.sin(Math.atan2(t.x - h.x, t.z - h.z) - h.yaw), Math.cos(Math.atan2(t.x - h.x, t.z - h.z) - h.yaw))) < 0.3;

export const SCENES = {
  approach: {
    label: 'Approach and look',
    about: 'You walk up to Greta. She stops, faces you for about 5 s, then carries on.',
    limit: 45, // now and then her next few strolls are all short ones
    setup(w, c) {
      c.greta = person(w, 'Greta', 0, 0);
      c.greta.order = { type: 'patrol', x: 0, z: 0 };
      c.greta.wanderTimer = 0;
      c.you = player(w, 10, 0);
      c.faced = 0;
    },
    step(w, c, dt) {
      if (c.greta.mind === 'talk') { stand(c.you); c.met = true; if (facing(c.greta, c.you)) c.faced += dt; } else if (!c.met) walk(c.you, c.greta.x, c.greta.z); else stand(c.you);
      if (c.met && c.greta.mind !== 'talk' && !c.from) c.from = { x: c.greta.x, z: c.greta.z };
    },
    judge(w, c) {
      if (!c.from) return null;
      if (c.faced < 4 || c.faced > 6.5) return `fail: faced you for ${c.faced.toFixed(1)} s`;
      return dist(c.greta.x, c.greta.z, c.from.x, c.from.z) > 1.5 ? 'pass' : null;
    },
  },
  alone: {
    label: 'Fighting alone',
    about: 'Otto has a pistol and four zombies coming at him.',
    limit: 40,
    setup(w, c) {
      c.otto = person(w, 'Otto', 0, 0, { pistol: 1, bullet: 40 });
      zombie(w, 12, 3); zombie(w, 13, -3); zombie(w, -13, 1); zombie(w, 1, 14);
      for (const z of w.zombies.values()) z.relentless = true;
    },
    judge: (w, c) => (c.otto.dead || c.otto.hp <= 0 ? 'fail: Otto died' : w.zombies.size ? null : 'pass'),
  },
  help: {
    label: 'Calling for help',
    about: 'Greta is unarmed and attacked by two zombies. Klaus sees her and comes with his bat.',
    limit: 40,
    setup(w, c) {
      c.greta = person(w, 'Greta', 0, 0);
      c.klaus = person(w, 'Klaus', 18, 2, { bat: 1 });
      zombie(w, -8, 2); zombie(w, -9, -2);
    },
    step(w, c) {
      if (c.greta.callUntil > w.time) c.called = true;
      if (c.klaus.helping === c.greta.id) c.answered = true;
    },
    judge(w, c) {
      for (const h of [c.greta, c.klaus]) if (h.hp <= 0) return `fail: ${h.name} died`;
      if (w.zombies.size) return null;
      return !c.called ? 'fail: nobody called' : !c.answered ? 'fail: Klaus did not come' : 'pass';
    },
  },
  horde: {
    label: 'Group against a horde',
    about: 'Four armed survivors against sixteen zombies from two sides. At least three must live.',
    limit: 70,
    setup(w, c) {
      c.crew = [
        person(w, 'Anna', -2, 0, { pistol: 1, bullet: 60 }), person(w, 'Otto', 2, 0, { rifle: 1, bullet: 40 }),
        person(w, 'Klaus', -1, 3, { bat: 1 }), person(w, 'Petra', 2, 3, { knife: 1 }),
      ];
      for (let i = 0; i < 8; i++) { zombie(w, -15 - (i % 3) * 3, -8 + i * 2.2); zombie(w, 15 + (i % 3) * 3, -8 + i * 2.2); }
      for (const z of w.zombies.values()) z.relentless = true;
      c.most = 0;
    },
    step(w, c) { // how many of them go for one and the same zombie
      const n = {};
      for (const h of c.crew) if (h.hp > 0 && h.foe) n[h.foe] = (n[h.foe] || 0) + 1;
      if (w.zombies.size >= 4) c.most = Math.max(c.most, ...Object.values(n), 0);
    },
    judge(w, c) {
      const left = c.crew.filter((h) => h.hp > 0).length;
      if (left < 3) return `fail: only ${left} left`;
      return w.zombies.size ? null : 'pass';
    },
  },
  follow: {
    label: 'Follow through a door',
    about: 'Two survivors follow you through a closed door and round the corner inside.',
    house: true,
    limit: 45,
    setup(w, c) {
      c.you = player(w, 0, 14);
      c.crew = [person(w, 'Greta', 3, 16), person(w, 'Klaus', -3, 17)];
      for (const h of c.crew) setOrder(w, c.you, h, 'follow');
      c.route = [[-9, 11], [-9, -9], [0, -10], [9, -9], [9, 9], [0, 10], [0, 5], [0, -3], [-4, -3]];
    },
    step(w, c) {
      const [x, z] = c.route[0] || [c.you.x, c.you.z];
      for (const d of w.doors.values()) if (!d.open && dist(c.you.x, c.you.z, d.x, d.z) < 2 && c.route.length < 5) w.handleUseDoor(c.you, { doorId: d.id });
      if (walk(c.you, x, z) && c.route.length) c.route.shift();
      if (!c.route.length) c.done = (c.done || w.time);
    },
    judge(w, c) {
      if (!c.done) return null;
      if (c.crew.every((h) => dist(h.x, h.z, c.you.x, c.you.z) < 5.5 && Math.abs(h.x) < 7 && Math.abs(h.z) < 6)) return 'pass';
      return w.time - c.done > 8 ? 'fail: someone was left behind' : null;
    },
  },
  loot: {
    label: 'Loot a house',
    about: 'Hans is told to loot. He opens the door, searches everything and keeps the finds.',
    house: true,
    limit: 60,
    setup(w, c) {
      c.you = player(w, 3, 13);
      c.hans = person(w, 'Hans', 0, 13);
      setOrder(w, c.you, c.hans, 'loot');
    },
    judge(w, c) {
      const all = Object.values(w.buildings).flatMap((b) => b.containers);
      if (c.hans.order?.type === 'loot') return null;
      if (!all.every((x) => w.containerState(x).empty)) return 'fail: he left something behind';
      return gearList(c.hans).length ? 'pass' : 'fail: his bag is empty';
    },
  },
  craft: {
    label: 'Work at the bench',
    about: 'Two lots of bullets wait on the bench. Anna has nothing to do and works; a zombie calls her away, then she goes on. Otto was told to stay.',
    limit: 60,
    setup(w, c) {
      c.bench = { id: 'bench', type: 'bench', x: 0, z: 0, rot: 0, hp: 150, buildingId: null };
      w.structures.set('bench', c.bench);
      put(w, c.bench, { what: 'bullets', name: 'Bullets (x12)', gives: ['bullet', 12], cost: { metal: 2 }, count: 2, work: 10, by: 'scene', paid: { own: {}, stash: { metal: 4 } } });
      c.anna = person(w, 'Anna', 7, 3, { bat: 1 });
      c.otto = person(w, 'Otto', -4, 2, { bat: 1 });
      c.otto.order = { type: 'stay', x: -4, z: 2 };
    },
    step(w, c, dt) {
      c.t = (c.t || 0) + dt;
      if (c.t > 5 && !c.came) { c.came = true; zombie(w, 9, -9).relentless = true; }
      if (c.otto.mind === 'bench') c.wrong = true;
    },
    judge(w, c) {
      if (c.wrong) return 'fail: Otto left his place';
      for (const h of [c.anna, c.otto]) if (h.hp <= 0) return `fail: ${h.name} died`;
      if (!c.bench.work || c.bench.work.jobs.length || w.zombies.size) return null;
      return c.bench.work.out.bullet !== 24 ? 'fail: bullets are missing' : 'pass';
    },
  },
};
export const SCENE_IDS = Object.keys(SCENES);
