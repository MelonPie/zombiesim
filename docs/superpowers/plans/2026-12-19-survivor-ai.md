# Survivor AI: plan (native execution, no commits: shared dirty tree)

**Spec:** `docs/superpowers/specs/2026-12-19-survivor-ai-design.md`

1. **Navigation** - `server/path.js` exports `findHumanPath`; `server/humanNav.js`
   `walkTo(world, h, x, z, speed, dt, stop)`. Test: round a wall, through a closed door.
2. **Gear** - `server/survivorGear.js`: `gearList, giveGear, takeGear, equipBest,
   healSelf, inheritGear`. Tests: best weapon with ammo, nothing lost or duplicated.
3. **Brain** - `server/survivorAI.js`: `tickHuman, setOrder, startTalk, endTalk`.
4. **Scenes** - `server/survivorScenes.js`, run by `test/survivor.test.js` and by the page.
5. **Protocol, saves** - orders and gear persist; contents only go to whoever has them open.
6. **Client** - wheel, crew column in the inventory, speech bubbles, attack animation.
7. **Test tab** - `/survivors.html`. 8. Browser check, docs, deploy.

**Review focus:** two players moving the same item; leader disconnects or dies while
followed; loot target behind unreachable walls; friend in the line of fire; abandoned
body must not share its owner's belt.
