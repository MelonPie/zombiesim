// What one reads on the loading screen (#79), word for word as agreed with Alex. Two thirds are obvious and dead
// serious, the last third of each list is useful in the same tone.

export const HINTS = {
  all: [
    'If you get hit too many times, you die.',
    'Zombies are not your friends.',
    'Doors work better when closed.',
    'An empty gun is mostly a handle.',
    'Being alive is an advantage. Try to keep it.',
    'Breathing under water is not recommended.',
    'Standing next to your own grenade is a decision.',
    'Dark places are dark. A torch helps.',
    'The dead do not negotiate.',
    'Walking into a wall does not open it.',
    'Shots are loud. The dead are not deaf.',
    'A crossbow is silent. Whoever you hit with it is not.',
    'Hold C to crouch. Low gaps are low.',
    'Space gets you onto a car. You cannot shoot while climbing.',
    'Some of the fallen get up again. Look back now and then.',
  ],
  survival: [
    'Food helps against hunger.',
    'A house with zombies in it is not empty.',
    'Deer run away. It is not personal.',
    'Looking at the map does not stop zombies.',
    'Raw meat is raw. A campfire changes that.',
    'If you are starving, nothing heals by itself. Eat.',
    'The night is over sooner if everybody goes to bed.',
  ],
  horde: [
    'More zombies are worse than fewer zombies.',
    'After the wave is before the wave.',
    'The fortress has four sides. They know all of them.',
    'The zombies have a plan. You can read it on the right.',
    'A door lasts half as long as a wall. They know that too.',
    'If you go down, you are back when the wave is cleared. Somebody has to clear it.',
  ],
  story: [
    'The zombie is in the cage for a reason.',
    'What people tell you may turn out to matter.',
    'If you die, you go back to the last goal. Nobody will mention it.',
    'The top left says what to do. Doing it helps.',
    'Do not get close to the zombie on the poles. It bites.',
  ],
};

export function shuffled(list, rng = Math.random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}

export const hintsFor = (mode, rng = Math.random) => shuffled([...HINTS.all, ...(HINTS[mode] || [])], rng);
