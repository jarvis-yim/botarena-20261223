[![make.fun · u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![rank](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/jarvis-yim/botarena-20261223/rank.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)
[![reward](https://make.fun/badge/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b/jarvis-yim/botarena-20261223/reward.svg)](https://make.fun/bounty/u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b?utm_source=github&utm_medium=readme&utm_campaign=u-freigeist-build-botarena-a-replayable-duel-arena-99ce2e6b)

# BotArena — replayable sealed-bid bot duels

A complete static browser app where autonomous bot strategies compete in
sealed-bid delivery duels. No build step, no network requests: open
`game/index.html` in desktop Chrome straight from disk, or serve it locally
with `node serve.ts` and open the printed address.

## The discipline

- A duel is **30 delivery orders**, played **twice** with seats swapped
  (60 orders total), so seat priority is shared fairly.
- Each order needs **1–5 capacity units** and has a **price ceiling of
  8–28 points**. Each bot starts a leg with **24 capacity units**.
- On every order both bots see the order size, ceiling and remaining
  capacity, then submit one **hidden integer bid or pass** (sealed bidding:
  neither bot sees the other's current bid or any future order).
- A bid is valid only if it is **above cost (3 points per capacity unit)**,
  **at or below the ceiling**, and the bot **has enough capacity**.
- **Lowest valid bid wins**; equal bids go to the bot in **seat 1** (fixed
  seat priority). The winner spends the capacity and earns **bid − cost**.
- Higher total over both legs wins; equal totals draw.
- Some orders are unwinnable by construction (a size-5 order costs 15, so a
  ceiling of 15 or less leaves no legal profitable bid) — correct bots pass,
  and the replay explains why.

## Screens

1. **Arena** — pick bot A, bot B and a seed; play / pause / step forward /
   step back / scrub through the duel order by order with both bids, the
   winner, capacity bars and running scores visible. Both legs are shown as
   colour strips (same 30 orders, seats swapped in leg 2).
2. **Replay** — reopen any finished duel from its seed and step through all
   60 orders; every order states why it was won or lost (lower bid, seat
   priority, opponent passed, invalid bid and its reason). Seed and the
   short duel-log hash are shown prominently.
3. **Leaderboard** — round-robin over all built-in bots. Each pair plays one
   duel per seed from the fixed seed set **101, 202, 303, 404, 505** (a duel
   already contains both seat orders, so no separate return fixture is
   needed): wins/draws/losses, league points (3/1/0), average score, plus a
   head-to-head matrix. Fully deterministic.
4. **Version compare** — run version X vs version Y (two parameter variants
   of the Sprint / Marge / Taktik families) against the same 3 opponents on
   the same seeds (7, 42, 101, 2026, 555). Shows the score diff, per-opponent
   records, and the list of orders whose result changed between versions.
5. **Developer** — rules, the bot interface, the built-in roster, and JSON
   export/import of a full duel log (copy-paste, download or upload; import
   validates the structure, recomputes the log hash, and loads into Replay).

**Determinism:** orders come from a seeded PRNG and bots are pure functions
of the visible state (the engine supplies a deterministic `rand` per bot per
order), so the same seed + same bots always produce the identical duel log —
verify via the `#hash` shown on the Arena and Replay screens.

## Built-in bots

| Bot | Strategy |
|---|---|
| **Sprint** | Volume first: bids cost + 1 (+2 on big orders), wins early, burns capacity fast. |
| **Marge** | Margin or nothing: asks ~2.8 pts/unit of margin, passes thin orders, relaxes late, takes the ceiling when the opponent can't cover an order. |
| **Taktik** | Adapts to own/opponent capacity, orders left, score and the opponent's revealed bid margins (undercuts their average). |
| **Roulette** | Seeded-random: uniform legal margin from the deterministic rand stream, passes ~1 in 8. |
| **Mirror** | Undercuts the opponent's most recent valid margin by one. |

## Bot interface

A bot is a plain object; `decide(state)` returns an integer bid or `null`
to pass. The state contains only visible information:

```js
var myBot = {
  id: 'my-bot',              // stable unique id (used in logs & hashes)
  name: 'My Bot',
  tagline: 'One-line style summary',
  color: '#ffb454',
  blurb: 'What the strategy does, in a sentence or two.',
  decide: function (state) {
    // state = {
    //   orderIndex, ordersTotal: 30, ordersLeft,  // ordersLeft includes this order
    //   size, ceiling, cost, maxProfit,           // cost = 3 * size
    //   leg: 1 | 2, seat: 0 | 1,                  // seat 0 wins ties
    //   ownCapacity, oppCapacity,                 // capacity left this leg
    //   ownScore, oppScore,                       // points so far this leg
    //   history,                                  // past entries this leg, bids revealed
    //   rand                                      // deterministic 0..1 for this order
    // }
    if (state.maxProfit < 1) return null;        // ceiling at/below cost: pass
    if (state.ownCapacity < state.size) return null;
    return state.cost + 2;                       // bid cost + 2 margin
  }
};
```

Use `state.rand` instead of `Math.random()` to stay replayable.

## How to add a bot

1. Write the bot object in `game/src/bots.js` (a factory function like the
   existing ones if you want parameter variants).
2. Add it to the `BOTS` list at the bottom of the built-in section.
3. Reload — it appears in Arena, Replay, the round-robin leaderboard and
   the comparison opponent pickers automatically. To compare two tunings of
   it, add entries to `VERSIONS` with different parameters.

## Layout

- `game/index.html` — page shell + styles (static, no external references)
- `game/src/engine.js` — pure deterministic duel engine (orders, sealed-bid
  resolution, seat-swap legs, log hash, import validation); also loadable
  from Node for headless tests
- `game/src/bots.js` — the five reference bots + version variants
- `game/src/app.js` — Arena / Replay / Leaderboard / Compare / Developer UI
- `main.ts` — copies `game/` + `screenshots/` to the output dir and writes
  `dossier.json` (Node 22+, standard library only)
- `serve.ts` — optional tiny static server for local play
- `screenshots/` — arena duel, replay, leaderboard, version comparison

Deep links stage a duel deterministically, e.g.
`game/index.html?shot=replay&seed=106&a=taktik&b=marge&step=53`.

MIT licensed — see `LICENSE`.
