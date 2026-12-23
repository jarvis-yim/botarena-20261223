/*
 * BotArena reference bots.
 *
 * Bot interface: an object { id, name, tagline, blurb, color, decide(state) }.
 * decide receives ONLY visible state and returns an integer bid or null
 * (pass). Visible state:
 *   orderIndex, ordersTotal, ordersLeft (incl. current), size, ceiling,
 *   cost (= 3 * size), maxProfit (= ceiling - cost), leg (1|2), seat (0|1),
 *   ownCapacity, oppCapacity, ownScore, oppScore,
 *   history (past entries of this leg, both bids revealed),
 *   rand (deterministic 0..1 value for this bot on this order).
 * A bot never sees the opponent's current bid or future orders — bidding
 * is sealed. Every bot below is a pure function of that state, so a duel
 * replays bit-for-bit from its seed.
 */
(function (root) {
  'use strict';

  function clampBid(state, wanted) {
    // Shared guard: never return an illegal bid on purpose.
    if (state.maxProfit < 1) return null;          // ceiling at/below cost
    if (state.ownCapacity < state.size) return null;
    var bid = Math.round(wanted);
    if (bid <= state.cost) bid = state.cost + 1;
    if (bid > state.ceiling) bid = state.ceiling;
    return bid;
  }

  function capacityPressure(state) {
    // >1 means capacity is plentiful for the orders that remain,
    // <1 means the bot must ration what is left.
    var expectedDemand = state.ordersLeft * 3; // average order size is 3
    return state.ownCapacity / Math.max(1, expectedDemand);
  }

  /* ---------------- Sprint: volume at any (small) margin ---------------- */

  function makeSprint(params) {
    var p = params || {};
    var baseMargin = p.baseMargin != null ? p.baseMargin : 1;
    var bigMargin = p.bigMargin != null ? p.bigMargin : 2;
    var reserveOrders = p.reserveOrders != null ? p.reserveOrders : 0;
    return {
      id: p.id || 'sprint',
      name: p.name || 'Sprint',
      tagline: 'Volume first',
      color: '#ffb454',
      blurb: 'Bids cost + 1 (cost + 2 on size 4–5) and tries to win almost ' +
        'every order early. Skips the biggest orders while the leg is young ' +
        'so capacity survives for small, efficient wins — but still burns ' +
        'fast and often watches the endgame from the bench.',
      decide: function (state) {
        if (state.maxProfit < 1 || state.ownCapacity < state.size) return null;
        // Sole possible bidder (opponent cannot cover this order): even a
        // sprinter takes the ceiling when nobody can undercut it.
        if (state.oppCapacity < state.size) return clampBid(state, state.ceiling);
        // Profit per capacity unit is what matters: a size-5 win at
        // margin 1 earns 0.2/unit, a size-1 win earns 1/unit. Ration the
        // big orders until the leg runs short.
        if (state.size >= 5 && state.ordersLeft > 7) return null;
        if (state.size >= 4 && state.ordersLeft > 16) return null;
        // Optional reserve: skip thin orders while many orders remain.
        if (reserveOrders > 0 && state.ordersLeft > reserveOrders &&
            state.maxProfit <= 2 && state.size >= 4) return null;
        var margin = state.size >= 4 ? bigMargin : baseMargin;
        return clampBid(state, state.cost + margin);
      }
    };
  }

  /* ---------------- Marge: hold out for margin ---------------- */

  function makeMarge(params) {
    var p = params || {};
    var minMargin = p.minMargin != null ? p.minMargin : 6;
    var perUnit = p.perUnit != null ? p.perUnit : 2.8;
    var lateRelax = p.lateRelax != null ? p.lateRelax : 6;
    return {
      id: p.id || 'marge',
      name: p.name || 'Marge',
      tagline: 'Margin or nothing',
      color: '#7ee2a8',
      blurb: 'Only plays when the ceiling leaves real profit: asks about ' +
        '2.8 pts of margin per capacity unit and passes thin orders. ' +
        'Relaxes late if capacity would otherwise go to waste.',
      decide: function (state) {
        if (state.maxProfit < 1 || state.ownCapacity < state.size) return null;
        // Opponent cannot cover this order: nobody can undercut, take the
        // whole ceiling instead of the usual asking margin.
        if (state.oppCapacity < state.size) return clampBid(state, state.ceiling);
        var wanted = Math.max(minMargin, Math.ceil(state.size * perUnit));
        if (state.ordersLeft <= lateRelax && capacityPressure(state) > 0.55) {
          wanted = Math.min(wanted, 2); // spend it or lose it
        }
        if (state.maxProfit < wanted) return null;
        return clampBid(state, state.cost + wanted);
      }
    };
  }

  /* ---------------- Taktik: reads the table ---------------- */

  function makeTaktik(params) {
    var p = params || {};
    var scarcityWeight = p.scarcityWeight != null ? p.scarcityWeight : 1.0;
    var undercut = p.undercut != null ? p.undercut : 1;
    var floorMargin = p.floorMargin != null ? p.floorMargin : 2;
    return {
      id: p.id || 'taktik',
      name: p.name || 'Taktik',
      tagline: 'Adapts to capacity & history',
      color: '#6fc3ff',
      blurb: 'Prices each order from three signals: how scarce its own ' +
        'capacity is versus orders left, how much capacity the opponent ' +
        'still holds, and the margins the opponent has actually bid so ' +
        'far this leg (it undercuts that average).',
      decide: function (state) {
        if (state.maxProfit < 1 || state.ownCapacity < state.size) return null;

        // What margin per capacity unit has the opponent been asking?
        // (revealed history only). Per-unit matters: undercutting a flat
        // average wins size-5 orders far too cheaply and loses size-1
        // orders it should take.
        var oppSeat = 1 - state.seat;
        var sameSize = [];
        var oppPerUnit = [];
        state.history.forEach(function (e) {
          if (!e.valid[oppSeat]) return;
          oppPerUnit.push((e.bids[oppSeat] - e.cost) / e.size);
          if (e.size === state.size) sameSize.push(e.bids[oppSeat] - e.cost);
        });
        var target;
        if (sameSize.length >= 2) {
          // Best signal: what the opponent actually asked for this size.
          var avgSame = sameSize.reduce(function (a, b) { return a + b; }, 0) / sameSize.length;
          target = Math.ceil(avgSame) - undercut;
        } else if (oppPerUnit.length >= 3) {
          var avgPerUnit = oppPerUnit.reduce(function (a, b) { return a + b; }, 0) / oppPerUnit.length;
          target = Math.floor(avgPerUnit * state.size) - undercut;
        } else {
          target = Math.max(3, state.size * 2);
        }

        // Scarcity: ration capacity when orders left outnumber it,
        // dump it when the leg is ending with capacity to spare.
        var pressure = capacityPressure(state);
        if (pressure < 0.45) target += Math.round(3 * scarcityWeight);
        else if (pressure < 0.7) target += Math.round(1.5 * scarcityWeight);
        else if (pressure > 1.1) target -= 2;
        if (state.ordersLeft <= 4 && state.ownCapacity >= state.size) {
          target = Math.min(target, 1);
        }
        // Opponent nearly empty: no need to bid low, take the ceiling side.
        if (state.oppCapacity < state.size) target = state.maxProfit;
        // Behind on score late: shave margin to actually win orders.
        if (state.ordersLeft <= 8 && state.ownScore < state.oppScore) target -= 1;

        target = Math.max(floorMargin, target);
        if (state.ordersLeft <= 4) target = Math.max(1, Math.min(target, 2));
        if (target > state.maxProfit) {
          // Only chase if the order is cheap in capacity or time is short.
          if (state.maxProfit >= 2 && (state.size <= 2 || state.ordersLeft <= 6)) {
            target = state.maxProfit;
          } else {
            return null;
          }
        }
        return clampBid(state, state.cost + target);
      }
    };
  }

  /* ---------------- Roulette: seeded random ---------------- */

  function makeRoulette(params) {
    var p = params || {};
    var passRate = p.passRate != null ? p.passRate : 0.12;
    return {
      id: p.id || 'roulette',
      name: p.name || 'Roulette',
      tagline: 'Seeded-random chaos',
      color: '#ff7eb6',
      blurb: 'Picks a uniformly random legal margin from the engine\u2019s ' +
        'deterministic rand stream and passes about one order in eight. ' +
        'Unpredictable to face, perfectly replayable from the seed.',
      decide: function (state) {
        if (state.maxProfit < 1 || state.ownCapacity < state.size) return null;
        if (state.rand < passRate) return null;
        var span = state.maxProfit; // margin 1..maxProfit
        var margin = 1 + Math.floor(((state.rand - passRate) / (1 - passRate)) * span);
        if (margin > state.maxProfit) margin = state.maxProfit;
        return clampBid(state, state.cost + margin);
      }
    };
  }

  /* ---------------- Mirror: undercut yesterday's bid ---------------- */

  function makeMirror(params) {
    var p = params || {};
    var openingMargin = p.openingMargin != null ? p.openingMargin : 4;
    return {
      id: p.id || 'mirror',
      name: p.name || 'Mirror',
      tagline: 'Undercuts your last margin',
      color: '#c4a7ff',
      blurb: 'Opens at cost + 4, then mirrors the opponent\u2019s most recent ' +
        'valid margin minus one. Strong against predictable bidders, ' +
        'helpless against a passer.',
      decide: function (state) {
        if (state.maxProfit < 1 || state.ownCapacity < state.size) return null;
        if (state.oppCapacity < state.size) return clampBid(state, state.ceiling);
        var oppSeat = 1 - state.seat;
        var lastMargin = null;
        for (var i = state.history.length - 1; i >= 0; i--) {
          var e = state.history[i];
          if (e.valid[oppSeat]) { lastMargin = e.bids[oppSeat] - e.cost; break; }
        }
        var margin = lastMargin === null ? openingMargin : Math.max(1, lastMargin - 1);
        if (state.ordersLeft <= 3 && state.ownCapacity >= state.size) margin = 1;
        if (margin > state.maxProfit) {
          return state.maxProfit >= 1 && state.size <= 2
            ? clampBid(state, state.ceiling) : null;
        }
        return clampBid(state, state.cost + margin);
      }
    };
  }

  var FACTORIES = {
    sprint: makeSprint,
    marge: makeMarge,
    taktik: makeTaktik,
    roulette: makeRoulette,
    mirror: makeMirror
  };

  var BOTS = [makeSprint(), makeMarge(), makeTaktik(), makeRoulette(), makeMirror()];

  function botById(id) {
    for (var i = 0; i < BOTS.length; i++) if (BOTS[i].id === id) return BOTS[i];
    return null;
  }

  /*
   * Version variants for the comparison screen: two parameterisations of
   * each of three strategy families. Same code path, different knobs —
   * exactly the "did my tweak help?" question the screen answers.
   */
  var VERSIONS = [
    { id: 'taktik-v1', family: 'taktik', name: 'Taktik v1 · cautious',
      note: 'scarcity weight 1.6, floor margin 3',
      make: function () { return makeTaktik({ id: 'taktik-v1', name: 'Taktik v1', scarcityWeight: 1.6, floorMargin: 3, undercut: 0 }); } },
    { id: 'taktik-v2', family: 'taktik', name: 'Taktik v2 · aggressive',
      note: 'scarcity weight 0.6, floor margin 1, undercuts by 2',
      make: function () { return makeTaktik({ id: 'taktik-v2', name: 'Taktik v2', scarcityWeight: 0.6, floorMargin: 1, undercut: 2 }); } },
    { id: 'sprint-v1', family: 'sprint', name: 'Sprint v1 · flat-out',
      note: 'cost + 1 on everything, no reserve',
      make: function () { return makeSprint({ id: 'sprint-v1', name: 'Sprint v1', baseMargin: 1, bigMargin: 1, reserveOrders: 0 }); } },
    { id: 'sprint-v2', family: 'sprint', name: 'Sprint v2 · reserved',
      note: 'cost + 2 on big orders, skips thin size-4/5 early',
      make: function () { return makeSprint({ id: 'sprint-v2', name: 'Sprint v2', baseMargin: 1, bigMargin: 3, reserveOrders: 12 }); } },
    { id: 'marge-v1', family: 'marge', name: 'Marge v1 · strict',
      note: 'min margin 7, 3.0 pts/unit, relaxes only in last 3',
      make: function () { return makeMarge({ id: 'marge-v1', name: 'Marge v1', minMargin: 7, perUnit: 3.0, lateRelax: 3 }); } },
    { id: 'marge-v2', family: 'marge', name: 'Marge v2 · loose',
      note: 'min margin 3, 1.8 pts/unit, relaxes in last 9',
      make: function () { return makeMarge({ id: 'marge-v2', name: 'Marge v2', minMargin: 3, perUnit: 1.8, lateRelax: 9 }); } }
  ];

  function versionById(id) {
    for (var i = 0; i < VERSIONS.length; i++) if (VERSIONS[i].id === id) return VERSIONS[i];
    return null;
  }

  var api = {
    BOTS: BOTS,
    VERSIONS: VERSIONS,
    botById: botById,
    versionById: versionById,
    factories: FACTORIES,
    makeSprint: makeSprint,
    makeMarge: makeMarge,
    makeTaktik: makeTaktik,
    makeRoulette: makeRoulette,
    makeMirror: makeMirror
  };

  root.BotArenaBots = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
