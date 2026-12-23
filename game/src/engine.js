/*
 * BotArena engine — pure, deterministic, no DOM, no network.
 *
 * A duel is 30 delivery orders played twice (two legs). In leg 2 the bots
 * swap seats, so any seat-priority advantage is shared. Each order needs
 * 1-5 capacity units and has a price ceiling of 8-28 points. Each bot
 * starts a leg with 24 capacity units. Bidding is sealed: both bots decide
 * from the same visible state, neither sees the other's current bid.
 *
 * A bid is valid only when it is an integer strictly above the bot's cost
 * (3 points per capacity unit), at or below the ceiling, and the bot still
 * holds enough capacity. The lowest valid bid wins; equal valid bids go to
 * the bot in seat 0 (fixed seat priority). The winner spends the capacity
 * and earns bid - cost points. Passing is always allowed.
 *
 * Note that some orders are unwinnable by construction: a size-5 order
 * costs 15, so a ceiling of 8-15 leaves no legal profitable bid. Correct
 * bots pass those; the log explains why.
 *
 * Determinism: orders come from a seeded PRNG, bots are pure functions of
 * the visible state (the engine hands each bot a deterministic `rand`
 * value per order), so seed + bot pair always yields the identical log.
 * The log carries a short FNV-1a hash over its canonical form.
 */
(function (root) {
  'use strict';

  var ORDERS_PER_LEG = 30;
  var START_CAPACITY = 24;
  var COST_PER_UNIT = 3;
  var MIN_SIZE = 1;
  var MAX_SIZE = 5;
  var MIN_CEILING = 8;
  var MAX_CEILING = 28;

  /* ---------- seeded PRNG (mulberry32 over a hashed seed) ---------- */

  function hashSeed(value) {
    // xmur3-style string hash -> 32-bit unsigned seed.
    var text = String(value);
    var h = 1779033703 ^ text.length;
    for (var i = 0; i < text.length; i++) {
      h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
      h = (h << 13) | (h >>> 19);
    }
    h = Math.imul(h ^ (h >>> 16), 2246822507);
    h = Math.imul(h ^ (h >>> 13), 3266489909);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function makeRng(seedValue) {
    var state = hashSeed(seedValue) || 0x9e3779b9;
    return function next() {
      state = (state + 0x6d2b79f5) >>> 0;
      var t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function randInt(rng, lo, hi) {
    return lo + Math.floor(rng() * (hi - lo + 1));
  }

  /* ---------- order sequence ---------- */

  function generateOrders(seed) {
    var rng = makeRng('botarena-orders:' + seed);
    var orders = [];
    for (var i = 0; i < ORDERS_PER_LEG; i++) {
      orders.push({
        index: i,
        size: randInt(rng, MIN_SIZE, MAX_SIZE),
        ceiling: randInt(rng, MIN_CEILING, MAX_CEILING)
      });
    }
    return orders;
  }

  function costOf(order) {
    return order.size * COST_PER_UNIT;
  }

  /* ---------- bid validation ---------- */

  // Returns { valid, reason } — reason is a stable machine code; the UI
  // turns it into a sentence. `bid` is null for a pass.
  function judgeBid(bid, order, capacity) {
    if (bid === null || bid === undefined) {
      return { valid: false, pass: true, reason: 'pass' };
    }
    if (typeof bid !== 'number' || !isFinite(bid) || Math.floor(bid) !== bid) {
      return { valid: false, pass: false, reason: 'not-integer' };
    }
    if (capacity < order.size) {
      return { valid: false, pass: false, reason: 'no-capacity' };
    }
    if (bid <= costOf(order)) {
      return { valid: false, pass: false, reason: 'at-or-below-cost' };
    }
    if (bid > order.ceiling) {
      return { valid: false, pass: false, reason: 'above-ceiling' };
    }
    return { valid: true, pass: false, reason: 'ok' };
  }

  var REASON_TEXT = {
    'pass': 'passed',
    'not-integer': 'bid was not a whole number',
    'no-capacity': 'not enough capacity left',
    'at-or-below-cost': 'bid at or below cost (must beat 3 pts/unit)',
    'above-ceiling': 'bid above the price ceiling',
    'ok': 'valid bid'
  };

  /* ---------- one leg ---------- */

  // seats: [botInSeat0, botInSeat1]; each bot is { id, name, decide(state) }.
  // decide returns an integer bid, or null/undefined to pass.
  function runLeg(seed, legNumber, orders, seats) {
    var capacity = [START_CAPACITY, START_CAPACITY];
    var score = [0, 0];
    var entries = [];
    // Per-bot deterministic random streams, reset each leg so a bot's
    // draws line up by order index across the seat swap.
    var streams = seats.map(function (bot) {
      return makeRng('botarena-bot:' + seed + ':' + bot.id);
    });

    for (var i = 0; i < orders.length; i++) {
      var order = orders[i];
      var cost = costOf(order);
      var bids = [null, null];
      var judged = [null, null];

      for (var seat = 0; seat < 2; seat++) {
        var state = {
          orderIndex: i,
          ordersTotal: orders.length,
          ordersLeft: orders.length - i, // including this order
          size: order.size,
          ceiling: order.ceiling,
          cost: cost,
          maxProfit: order.ceiling - cost,
          leg: legNumber,
          seat: seat,
          ownCapacity: capacity[seat],
          oppCapacity: capacity[1 - seat],
          ownScore: score[seat],
          oppScore: score[1 - seat],
          history: entries.slice(),
          rand: streams[seat]()
        };
        var raw = null;
        try {
          raw = seats[seat].decide(state);
        } catch (err) {
          raw = null; // a crashing bot passes; the log still completes
        }
        bids[seat] = raw === undefined ? null : raw;
        judged[seat] = judgeBid(bids[seat], order, capacity[seat]);
      }

      var winnerSeat = -1;
      var outcome;
      if (judged[0].valid && judged[1].valid) {
        if (bids[0] < bids[1]) { winnerSeat = 0; outcome = 'lower-bid'; }
        else if (bids[1] < bids[0]) { winnerSeat = 1; outcome = 'lower-bid'; }
        else { winnerSeat = 0; outcome = 'seat-priority'; }
      } else if (judged[0].valid) {
        winnerSeat = 0;
        outcome = judged[1].pass ? 'opponent-passed' : 'opponent-invalid';
      } else if (judged[1].valid) {
        winnerSeat = 1;
        outcome = judged[0].pass ? 'opponent-passed' : 'opponent-invalid';
      } else {
        outcome = (judged[0].pass && judged[1].pass) ? 'both-passed' : 'no-valid-bid';
      }

      var profit = 0;
      if (winnerSeat >= 0) {
        profit = bids[winnerSeat] - cost;
        capacity[winnerSeat] -= order.size;
        score[winnerSeat] += profit;
      }

      entries.push({
        leg: legNumber,
        index: i,
        size: order.size,
        ceiling: order.ceiling,
        cost: cost,
        bids: bids.slice(),
        valid: [judged[0].valid, judged[1].valid],
        bidReasons: [judged[0].reason, judged[1].reason],
        winnerSeat: winnerSeat,
        winnerId: winnerSeat >= 0 ? seats[winnerSeat].id : null,
        outcome: outcome,
        profit: profit,
        capacityAfter: capacity.slice(),
        scoreAfter: score.slice()
      });
    }

    return {
      leg: legNumber,
      seats: [seats[0].id, seats[1].id],
      entries: entries,
      legScore: score.slice(),
      capacityLeft: capacity.slice()
    };
  }

  /* ---------- full duel (two legs, seats swapped) ---------- */

  function runDuel(seed, botA, botB) {
    var orders = generateOrders(seed);
    var leg1 = runLeg(seed, 1, orders, [botA, botB]);
    var leg2 = runLeg(seed, 2, orders, [botB, botA]);

    // Totals are reported from bot A's perspective: leg1 seat 0 + leg2 seat 1.
    var totalA = leg1.legScore[0] + leg2.legScore[1];
    var totalB = leg1.legScore[1] + leg2.legScore[0];
    var log = {
      format: 'botarena-duel/v1',
      seed: seed,
      bots: [
        { id: botA.id, name: botA.name },
        { id: botB.id, name: botB.name }
      ],
      orders: orders,
      legs: [leg1, leg2],
      totals: [totalA, totalB],
      winnerId: totalA > totalB ? botA.id : (totalB > totalA ? botB.id : null),
      draw: totalA === totalB
    };
    log.hash = hashLog(log);
    return log;
  }

  /* ---------- canonical form + short hash ---------- */

  function canonical(value) {
    if (value === null || typeof value !== 'object') return JSON.stringify(value);
    if (Array.isArray(value)) {
      return '[' + value.map(canonical).join(',') + ']';
    }
    var keys = Object.keys(value).filter(function (k) { return k !== 'hash'; }).sort();
    return '{' + keys.map(function (k) {
      return JSON.stringify(k) + ':' + canonical(value[k]);
    }).join(',') + '}';
  }

  function fnv1a(text) {
    var h = 0x811c9dc5;
    for (var i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return ('0000000' + (h >>> 0).toString(16)).slice(-8);
  }

  function hashLog(log) {
    return fnv1a(canonical(log));
  }

  /* ---------- import validation ---------- */

  // Structural validation for an imported duel log. Returns
  // { ok: true, log } or { ok: false, errors: [...] }.
  function validateLog(value) {
    var errors = [];
    function fail(msg) { errors.push(msg); }
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return { ok: false, errors: ['top level must be a JSON object'] };
    }
    if (value.format !== 'botarena-duel/v1') fail('format must be "botarena-duel/v1"');
    if (typeof value.seed !== 'number' && typeof value.seed !== 'string') {
      fail('seed must be a number or string');
    }
    if (!Array.isArray(value.bots) || value.bots.length !== 2 ||
        value.bots.some(function (b) { return !b || typeof b.id !== 'string' || typeof b.name !== 'string'; })) {
      fail('bots must be two {id, name} objects');
    }
    if (!Array.isArray(value.orders) || value.orders.length !== ORDERS_PER_LEG) {
      fail('orders must contain exactly ' + ORDERS_PER_LEG + ' orders');
    } else {
      value.orders.forEach(function (o, i) {
        if (!o || o.size < MIN_SIZE || o.size > MAX_SIZE ||
            o.ceiling < MIN_CEILING || o.ceiling > MAX_CEILING) {
          fail('order ' + (i + 1) + ' size/ceiling out of range');
        }
      });
    }
    if (!Array.isArray(value.legs) || value.legs.length !== 2) {
      fail('legs must contain exactly 2 legs');
    } else {
      value.legs.forEach(function (leg, li) {
        if (!leg || !Array.isArray(leg.entries) || leg.entries.length !== ORDERS_PER_LEG) {
          fail('leg ' + (li + 1) + ' must contain ' + ORDERS_PER_LEG + ' entries');
          return;
        }
        leg.entries.forEach(function (e, i) {
          if (!e || !Array.isArray(e.bids) || e.bids.length !== 2 ||
              !Array.isArray(e.capacityAfter) || !Array.isArray(e.scoreAfter) ||
              typeof e.winnerSeat !== 'number') {
            fail('leg ' + (li + 1) + ' entry ' + (i + 1) + ' is malformed');
          }
        });
      });
    }
    if (!Array.isArray(value.totals) || value.totals.length !== 2 ||
        value.totals.some(function (t) { return typeof t !== 'number'; })) {
      fail('totals must be two numbers');
    }
    if (errors.length) return { ok: false, errors: errors.slice(0, 6) };
    // Recompute the hash; a mismatch means the log was edited after export.
    var recomputed = hashLog(value);
    var copy = JSON.parse(JSON.stringify(value));
    copy.hash = recomputed;
    copy.hashMatches = value.hash === recomputed;
    return { ok: true, log: copy };
  }

  /* ---------- human explanation of one entry ---------- */

  function explainEntry(entry, seatNames) {
    var parts = [];
    for (var seat = 0; seat < 2; seat++) {
      var bid = entry.bids[seat];
      if (bid === null || bid === undefined) {
        parts.push(seatNames[seat] + ' passed');
      } else if (!entry.valid[seat]) {
        parts.push(seatNames[seat] + ' bid ' + bid + ' — invalid: ' +
          (REASON_TEXT[entry.bidReasons[seat]] || entry.bidReasons[seat]));
      } else {
        parts.push(seatNames[seat] + ' bid ' + bid +
          ' (margin ' + (bid - entry.cost) + ')');
      }
    }
    var verdict;
    if (entry.winnerSeat < 0) {
      verdict = entry.outcome === 'both-passed'
        ? 'Nobody wins this order — both bots passed' +
          (entry.ceiling <= entry.cost
            ? ' (ceiling ' + entry.ceiling + ' is at or below cost ' + entry.cost +
              ', so no legal profitable bid exists).'
            : '.')
        : 'Nobody wins this order — no valid bid.';
    } else {
      var why = {
        'lower-bid': 'lowest valid bid wins',
        'seat-priority': 'equal bids, so seat priority (seat 1) decides',
        'opponent-passed': 'the only valid bid — opponent passed',
        'opponent-invalid': 'the only valid bid — opponent bid was invalid'
      }[entry.outcome] || entry.outcome;
      verdict = seatNames[entry.winnerSeat] + ' wins: ' + why +
        '. Spends ' + entry.size + ' capacity, earns ' + entry.bids[entry.winnerSeat] +
        ' − ' + entry.cost + ' = ' + entry.profit + ' pts.';
    }
    return { bids: parts, verdict: verdict };
  }

  var api = {
    ORDERS_PER_LEG: ORDERS_PER_LEG,
    START_CAPACITY: START_CAPACITY,
    COST_PER_UNIT: COST_PER_UNIT,
    generateOrders: generateOrders,
    costOf: costOf,
    judgeBid: judgeBid,
    runLeg: runLeg,
    runDuel: runDuel,
    hashLog: hashLog,
    canonical: canonical,
    validateLog: validateLog,
    explainEntry: explainEntry,
    REASON_TEXT: REASON_TEXT,
    makeRng: makeRng,
    hashSeed: hashSeed
  };

  root.BotArenaEngine = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
