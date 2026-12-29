// Crews of players (#77): who belongs together, who leads, who was asked. In the code it is `clan`, because "crew"
// means the AI survivors there (crew.js); players read "crew".
//
// All rules are here and nothing of sockets: whoever calls hands in usernames of connections, never of messages, who is
// online and the time in seconds. An action returns null when done, else the sentence for the player. It hangs on the
// world (`world.clans`, Survival only) and is saved with it, so it is gone when the map is started over.

import { cleanName } from './bases.js';

export const CLAN = { NAME: 24, INVITE: 60, AGAIN: 60 }; // letters; s an invitation is open; s until one who declined is asked again

const key = (name) => (typeof name === 'string' ? name.toLowerCase() : '');
const shown = (name) => (typeof name === 'string' && cleanName(name, 20)) || 'Nobody of that name';

const LEADERS = 'Only a leader can do that.', NONE = 'You are in no crew.', HAS = 'You are in a crew already.';
const CLOSED = 'That invitation is no longer open.', NAMELESS = 'A crew needs a name.', TAKEN = 'There is a crew of that name already.';

export class Clans {
  constructor(saved) {
    this.clans = new Map((saved?.clans || []).map((c) => [c.id, c])); // id -> { id, name, members: [{ name, leader, since }] }
    this.told = new Map(saved?.news || []); // username -> what to tell them when they are here
    this.seq = saved?.seq || 1; // for ids and `since`: a number never comes back, bases will name the crew they belong to
    this.byName = new Map(); // username -> their clan
    for (const c of this.clans.values()) for (const m of c.members) this.byName.set(key(m.name), c);
    this.invites = []; // { clan, from, to, until }, not saved
    this.declined = []; // { clan, to, until }
  }

  save() { return { clans: [...this.clans.values()], news: [...this.told], seq: this.seq }; }

  of(who) { return this.byName.get(key(who)) || null; }
  _member(who) { return this.of(who)?.members.find((m) => key(m.name) === key(who)) || null; }

  found(who, name) {
    if (this.of(who)) return HAS;
    const called = cleanName(name, CLAN.NAME), no = this._nameless(called);
    if (no) return no;
    const c = { id: `k${this.seq++}`, name: called, members: [] };
    this.clans.set(c.id, c);
    this._join(c, who, true);
    return null;
  }

  rename(who, name) {
    if (!this._member(who)?.leader) return LEADERS;
    const c = this.of(who), called = cleanName(name, CLAN.NAME), no = this._nameless(called, c);
    if (no) return no;
    c.name = called;
    return null;
  }
  _nameless(name, self) {
    if (!name) return NAMELESS;
    for (const c of this.clans.values()) if (c !== self && key(c.name) === key(name)) return TAKEN;
    return null;
  }

  invite(who, whom, online, now) {
    const c = this.of(who);
    if (!c) return NONE;
    if (key(whom) === key(who)) return 'You are in it yourself.';
    const to = online.find((n) => key(n) === key(whom));
    if (!to) return `${shown(whom)} is not here.`;
    if (this.of(to)) return `${to} is in a crew already.`;
    this._lapse(now);
    if ([...this.invites, ...this.declined].some((i) => i.clan === c && key(i.to) === key(to))) return `${to} was asked already.`;
    this.invites.push({ clan: c, from: who, to, until: now + CLAN.INVITE });
    return null;
  }

  accept(who, clanId, now) {
    const i = this._invitation(who, clanId, now);
    if (!i) return CLOSED;
    if (this.of(who)) return HAS;
    this._join(i.clan, who, false);
    return null;
  }

  decline(who, clanId, now) {
    const i = this._invitation(who, clanId, now);
    if (!i) return CLOSED;
    this.invites = this.invites.filter((o) => o !== i);
    this.declined.push({ clan: i.clan, to: who, until: now + CLAN.AGAIN });
    return null;
  }

  makeLeader(who, whom) {
    const { m, no } = this._ordinary(who, whom);
    if (m) m.leader = true;
    return no;
  }

  stepDown(who) {
    const me = this._member(who);
    if (!me?.leader) return LEADERS;
    if (this.of(who).members.filter((m) => m.leader).length < 2) return 'Make somebody else leader first.';
    me.leader = false;
    return null;
  }

  kick(who, whom) {
    const { m, no } = this._ordinary(who, whom);
    if (!m) return no;
    const c = this.of(who);
    this._remove(c, m);
    this.told.set(key(m.name), [...(this.told.get(key(m.name)) || []), `You are no longer in ${c.name}.`]);
    return null;
  }

  leave(who) {
    const c = this.of(who);
    if (!c) return NONE;
    this._remove(c, this._member(who));
    return null;
  }

  // Leaders first, then whoever is there longest; `others` are here and in no crew.
  view(who, online, now) {
    this._lapse(now);
    const c = this.of(who), here = new Map(online.map((n) => [key(n), n]));
    const members = c && [...c.members].sort((a, b) => b.leader - a.leader || a.since - b.since);
    return {
      clan: c && { id: c.id, name: c.name, members: members.map((m) => ({ name: m.name, leader: m.leader, online: here.has(key(m.name)) })) },
      invites: this.invites.filter((i) => key(i.to) === key(who)).map((i) => ({ id: i.clan.id, name: i.clan.name, from: i.from })),
      others: [...here].filter(([k]) => k !== key(who) && !this.byName.has(k)).map(([, n]) => n).sort((a, b) => a.localeCompare(b)),
    };
  }

  // What happened to somebody, told once.
  news(who) {
    const out = this.told.get(key(who)) || [];
    this.told.delete(key(who));
    return out;
  }

  _lapse(now) {
    this.invites = this.invites.filter((i) => i.until > now);
    this.declined = this.declined.filter((i) => i.until > now);
  }
  _invitation(who, clanId, now) {
    this._lapse(now);
    return this.invites.find((i) => i.clan.id === clanId && key(i.to) === key(who));
  }
  // The ordinary member `whom` that the leader `who` means, or why not.
  _ordinary(who, whom) {
    if (!this._member(who)?.leader) return { no: LEADERS };
    const m = this.of(whom) === this.of(who) && this._member(whom);
    if (!m) return { no: `${shown(whom)} is not in your crew.` };
    return m.leader ? { no: `${m.name} is a leader.` } : { m, no: null };
  }
  _join(c, who, leader) {
    c.members.push({ name: who, leader, since: this.seq++ });
    this.byName.set(key(who), c);
    this.invites = this.invites.filter((i) => key(i.to) !== key(who));
  }
  // With them go the invitations they sent; the last one takes the crew along, and nobody is left without a leader.
  _remove(c, m) {
    c.members = c.members.filter((o) => o !== m);
    this.byName.delete(key(m.name));
    this.invites = this.invites.filter((i) => i.clan !== c || key(i.from) !== key(m.name));
    if (!c.members.length) this.clans.delete(c.id);
    else if (!c.members.some((o) => o.leader)) c.members.reduce((a, b) => (b.since < a.since ? b : a)).leader = true;
  }
}

const ACTIONS = new Map(Object.entries({
  found: (c, who, m) => c.found(who, m.name),
  rename: (c, who, m) => c.rename(who, m.name),
  invite: (c, who, m, online, now) => c.invite(who, m.name, online, now),
  accept: (c, who, m, online, now) => c.accept(who, m.id, now),
  decline: (c, who, m, online, now) => c.decline(who, m.id, now),
  leader: (c, who, m) => c.makeLeader(who, m.name),
  stepDown: (c, who) => c.stepDown(who),
  kick: (c, who, m) => c.kick(who, m.name),
  leave: (c, who) => c.leave(who),
}));
// A message of the page of `who`: { action, name?, id? }. undefined: there is no such action.
export const clanAction = (clans, who, msg, online, now) => ACTIONS.get(msg.action)?.(clans, who, msg, online, now);
