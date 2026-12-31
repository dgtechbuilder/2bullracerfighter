# Bull Racer: Village Stampede

A local 1–2 player browser game set in a small African village. Bulls fight on the
village football field while the crowd watches from the stands. Every so often the
bulls break loose and stampede through the village, chasing everyone out of the football field
in the middle into the maize farms, the hut villages and the narrow town streets.

**Play:** open `index.html` in a browser. No install, no build step. The game is drawn in
isometric 3D with three.js (loaded from a CDN); if that can't load, it falls back to a flat
top-down 2D view.

## Teams

| Team | How you score |
| --- | --- |
| **Bulls** | Ram other bulls (+15), flatten villagers (+10), flatten a human villager (+30). Chaos wins. |
| **Crowd** | Survive stampedes (+1/s), feed a bull corn (+18), put a bull to sleep with 3 corn (+90), blind a bull with a red cloth (+10). |

Each player picks a side on the title screen. Both on the same side is co-op; opposite
sides is versus. Highest team score when the match ends wins.

## Match flow

Bull fight (≈20s) → Stampede (≈30s), three times, with a longer final stampede.

- **Bull fight:** bulls return to the field and lock horns. The wall round the field is
  broken into short rail sections with wide gaps, so everyone can cut straight across.
- **Stampede:** bulls chase the crowd anywhere on the map.
- **Charge warning:** a bull paws the ground and its lane lights up red before it charges, so there is always a moment to dodge.
- **Final stampede:** a wall of dust closes in on the football field in four steps. The next ring is
  shown first (and on the mini-map). In the dust everyone is slower and villagers earn nothing for surviving.
- **Catch-up help:** the side that is behind gets help that grows with the gap and fades as it catches up.
  Bulls charge again sooner; the crowd gets fuller corn sacks. The top bar shows when it is on.
- **Result:** a bar shows how close the losing side came. Space (or the controller's OK button) starts a rematch
  with the same sides, Esc goes to the menu.

## Controls

| | Player 1 | Player 2 |
| --- | --- | --- |
| Move | WASD | Arrow keys |
| Charge (bull) / throw corn (villager) | F | Enter |
| Throw red cloth (villager) | Q or R | ' or Num1 |
| Trot (bull) / sprint (villager) | Left Shift | Right Shift |

Gamepads work too (stick to move, A to act, B/RT to sprint, Start to begin).

**Pause menu** (Esc, P or Start): resume, change any key for either player (saved in the browser),
restart the match, or exit to the main menu.

## Tips

- Villagers: double-tap any direction (or flick the stick/joystick twice) to dive-roll that way.
  You can't be hit mid-roll, and there's a short cooldown.

- Corn on the ground lures bulls: lay a trail and lead them to sleep.
- Some farm plots are fenced with two gates. Fences stop bulls but not people. Narrow alleys in town are too tight for a bull.
- Tree canopies hide you on screen, not from the bulls.
- Grab glowing corn sacks to refill (max 6).
- Bulls can wreck the village: charge into huts, houses, market stalls, fences and trees to smash them (houses take a few hits, a charge counts double). Every wreck scores for the bulls, and in a stampede AI bulls go looking for things to break when nobody is close.
- Red cloth: throw it over a bull's head and it stumbles about blind for about 3 seconds. After it shakes the cloth off, it can't be blinded again for 20 seconds. You start with one and sacks give more (max 3). A bull player who is blinded sees a red cloth over their screen; tune its strength with `T.clothOverlay` (0.2 = 80% see-through).

## Hosting on GitHub Pages

It's a static site with no build step. In the repo's **Settings → Pages**, choose
**Deploy from a branch**, pick the default branch and `/ (root)`, and save.

## Files

- `index.html` – page shell
- `feel.js` – screen effects setting (Full, Gentle, Off, in the pause menu), camera nudge and the "so close" bar; the same file is used in Kunta's other web games
- `game.js` – game logic, HUD and the 2D fallback view. Tuning values live in the `T` object at the top.
- `render3d.js` – isometric 3D renderer: buildings, huts, crops, villagers and bulls.
- `touch.js` – on-screen joystick and buttons for phones.

## Game controllers

Connect a controller and press any button: Xbox, PlayStation, Nintendo Switch, 8BitDo and other USB pads, and clip-on phone
controllers all work, with the right button names on screen. Select (or F2) lists the controls and sets up a controller whose
buttons come out mixed up. Keyboard and touch still work, and the game pauses if a controller drops out. `pad.js` reads the controllers. Two players can share a screen with one controller each.
