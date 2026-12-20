// Which models each catalog element may use, and how to find them.
//
// `kw`      — Poly Pizza search keywords, best first. A candidate must match one
//             of these in its Title or Tags; the API's own ranking is too loose
//             ("bench" returns Crowbar, "locker" returns Padlock).
// `category`— optional Poly Pizza category filter (objects, clutter, weapons,
//             furniture-decor, nature, characters, food-drink, transport).
// `fix`     — corrective rotation (radians) baked into the file, filled in after
//             the contact-sheet review for models that arrive mis-oriented.
//
// Files land as `<modelKey>_<slug>.glb`, the convention modelsFor() in
// client/debug/catalog.js keys off, so each one shows up on exactly one element.
//
// NOTE: the CHARACTERS (zombie / player / survivor) are deliberately absent.
// Low-poly marketplace characters read as fantasy — knights, mages, skeletons —
// which is wrong for a post-apocalyptic game, and a rig also has to carry the
// idle/walk/run/attack clips the state machine needs. They come from
// scripts/import-characters.mjs instead (Mixamo / Fab FBX exports).

// Poly Pizza model IDs rejected during the contact-sheet review — things the
// automatic filters can't judge. Keep the reason: it stops a later re-run from
// quietly pulling the same model back in.
export const REJECT_IDS = new Set([
  'yyW7pc4MG0', // "Rifle" — renders as an unlit black silhouette
  'IYdpAod3i2', // "Turret" — a robot bust, reads as neither tower nor turret
  '1ZOOBR4nDB2', // "Bandage" — degenerate, zero-height plane
  'phmPZCnGOA', // "Grenade Launcher" — UVs land on a black swatch of the shared
                // palette, so it renders as an unlit silhouette
]);

export const MANIFEST = {
  // characters intentionally omitted — see the note above

  // ---- structures ----
  workbench: { kw: ['workbench', 'work bench', 'table saw', 'anvil'], category: 'furniture-decor' },
  wall: { kw: ['stone wall', 'wooden wall', 'barricade', 'concrete barrier'] },
  gate: { kw: ['gate', 'fence gate', 'wooden gate', 'door'] },
  tower: { kw: ['watchtower', 'guard tower', 'lookout tower', 'turret'] },
  garden: { kw: ['crops', 'vegetable garden', 'flower bed', 'planter'], category: 'nature' },
  torch: { kw: ['torch', 'brazier', 'lantern', 'campfire'] },

  // ---- containers ----
  cupboard: { kw: ['cupboard', 'cabinet', 'kitchen cabinet', 'closet'], category: 'furniture-decor' },
  fridge: { kw: ['fridge', 'refrigerator'], category: 'furniture-decor' },
  drawer: { kw: ['drawer', 'dresser', 'chest of drawers', 'nightstand'], category: 'furniture-decor' },
  locker: { kw: ['locker', 'metal locker', 'cabinet', 'safe'], category: 'furniture-decor' },
  crate: { kw: ['crate', 'wooden crate', 'supply crate', 'box'] },
  toolbox: { kw: ['toolbox', 'tool box', 'tool case'] },

  // ---- items ----
  item_wood: { kw: ['wood plank', 'log', 'lumber', 'wood pile'] },
  item_metal: { kw: ['scrap', 'metal', 'ingot', 'pipe', 'anvil'] },
  item_nails: { kw: ['nails', 'screw', 'bolt', 'nail'] },
  item_cloth: { kw: ['cloth', 'fabric', 'bandage', 'rag'] },
  item_electronics: { kw: ['circuit board', 'battery', 'electronics', 'radio'] },
  item_plastic: { kw: ['plastic bottle', 'jerrycan', 'canister', 'bottle'] },

  // ---- weapons (also reviewed in the /debug first-person pose) ----
  pistol: { kw: ['pistol', 'handgun', 'revolver'], category: 'weapons' },
  rifle: { kw: ['rifle', 'assault rifle', 'shotgun', 'sniper rifle'], category: 'weapons' },
  bat: { kw: ['baseball bat', 'cricket bat', 'club', 'crowbar'], category: 'weapons' },
  grenade: { kw: ['grenade', 'bomb', 'dynamite'], category: 'weapons' },
  pickaxe: { kw: ['pickaxe', 'pick axe', 'mining pick', 'axe'], category: 'weapons' },
  // The RPG shipped without a model at all — the player saw empty hands. Its
  // files are pinned by download URL rather than searched: launchers are filed
  // under a dozen different keywords on Poly Pizza and most hits are sci-fi
  // blasters, and pinning also makes `node scripts/fetch-models.mjs rpg` work
  // without an API token. `stock: true` marks the one that lands as rpg.glb,
  // the model the game uses when /debug has no override.
  rpg: {
    kw: ['rocket launcher', 'bazooka', 'rpg', 'grenade launcher'],
    category: 'weapons',
    pinned: [
      {
        url: 'https://static.poly.pizza/613e3b1b-d07c-496b-94a1-7c85b507bac4.glb',
        // arrives barrel-along-Z already (so the automatic alignment finds
        // nothing to do) but rolled onto its side: the two grips stick out
        // sideways along +X instead of hanging under the tube. Roll it -90°
        // about the barrel so the handles point down (report ckc5o).
        fix: { rotZ: -Math.PI / 2 },
        title: 'Bazooka', creator: 'CreativeTrio', stock: true,
        creatorUrl: 'https://poly.pizza/u/CreativeTrio',
        licence: 'CC0 1.0', source: 'https://poly.pizza/m/eJNzLpBsEt',
      },
      {
        url: 'https://static.poly.pizza/4b445cbf-38b6-43f3-afd6-32d88e8f074b.glb',
        // arrives barrel-along-X; the automatic X->Z alignment turns it the
        // wrong way round (loaded rockets facing the player), so pin the yaw
        fix: { rotY: -Math.PI / 2 },
        title: 'Rocket Launcher', creator: 'Quaternius',
        creatorUrl: 'https://poly.pizza/u/Quaternius',
        licence: 'CC0 1.0', source: 'https://poly.pizza/m/GCqUvqleqN',
      },
    ],
  },
};

// Elements whose stock look is procedural, so there is no reference GLB to size
// new models against — the target box comes from these dimensions instead
// (metres, matching the factories in client/render/assets.js).
export const PROCEDURAL_SIZE = {
  wall: { w: 2.0, h: 2.2, d: 0.3 },
  gate: { w: 2.0, h: 2.2, d: 0.3 },
  tower: { w: 1.6, h: 4.0, d: 1.6 },
  garden: { w: 2.0, h: 0.5, d: 2.0 },
  torch: { w: 0.3, h: 1.6, d: 0.3 },
  fridge: { w: 0.7, h: 1.7, d: 0.7 },
  drawer: { w: 0.9, h: 0.8, d: 0.5 },
  grenade: { w: 0.12, h: 0.16, d: 0.12 },
  // launcher tube, sized off the rifle (0.95 m long) — an RPG-7 is a bit longer
  rpg: { w: 0.12, h: 0.22, d: 1.1 },
};
