// Taking over a house next door, from the vote that was won (politics.js proposeHouse) to moving in.

export class Takeover {
  constructor(sim) { this.sim = sim; this.stop(); }
  get on() { return !!this.stage; }
  // `by`: the name of whoever proposed it
  begin(id, by) { Object.assign(this, { id, stage: 'search', by, t: this.sim.t }); }
  stop() { Object.assign(this, { id: null, stage: null, by: null, t: 0 }); }
}
