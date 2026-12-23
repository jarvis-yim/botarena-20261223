/*
 * BotArena UI. All duel maths lives in engine.js / bots.js; this file only
 * renders logs and wires controls. A duel log is computed once, in full,
 * and the Arena/Replay cursors simply reveal it order by order — which is
 * exactly why a replay can never disagree with the live duel.
 */
(function () {
  'use strict';
  var E = window.BotArenaEngine;
  var B = window.BotArenaBots;
  var BOARD_SEEDS = [101, 202, 303, 404, 505];
  var COMPARE_SEEDS = [7, 42, 101, 2026, 555];
  var FALLBACK_COLORS = ['#ffb454', '#6fc3ff', '#7ee2a8', '#ff7eb6', '#c4a7ff'];

  function $(id) { return document.getElementById(id); }
  function esc(text) {
    return String(text).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }
  function botMeta(log, which) {
    var info = log.bots[which];
    var known = B.botById(info.id);
    return {
      id: info.id,
      name: info.name,
      tagline: known ? known.tagline : 'Imported bot',
      color: known ? known.color : FALLBACK_COLORS[which % FALLBACK_COLORS.length]
    };
  }
  function flatEntries(log) {
    return log.legs[0].entries.concat(log.legs[1].entries);
  }
  // Seat of bot A (index 0) / bot B (index 1) in a leg: leg 1 seats are
  // [A, B], leg 2 swaps to [B, A].
  function seatOf(botIndex, leg) {
    return leg === 1 ? botIndex : 1 - botIndex;
  }

  /* ---------- derived state at a cursor (0..60 revealed orders) ---------- */

  function derive(log, cursor) {
    var entries = flatEntries(log);
    var current = cursor > 0 ? entries[cursor - 1] : null;
    var next = cursor < entries.length ? entries[cursor] : null;
    var shown = current || next;
    var leg = shown ? shown.leg : 2;
    var totals = [0, 0];
    var wins = [0, 0];
    var legScores = [0, 0];
    for (var i = 0; i < cursor; i++) {
      var e = entries[i];
      if (e.winnerId === log.bots[0].id) { totals[0] += e.profit; wins[0]++; }
      if (e.winnerId === log.bots[1].id) { totals[1] += e.profit; wins[1]++; }
      if (e.leg === leg) {
        if (e.winnerId === log.bots[0].id) legScores[0] += e.profit;
        if (e.winnerId === log.bots[1].id) legScores[1] += e.profit;
      }
    }
    var capacity = [E.START_CAPACITY, E.START_CAPACITY];
    if (current) {
      capacity[0] = current.capacityAfter[seatOf(0, current.leg)];
      capacity[1] = current.capacityAfter[seatOf(1, current.leg)];
    }
    return {
      entries: entries, current: current, next: next, shown: shown, leg: leg,
      totals: totals, wins: wins, legScores: legScores, capacity: capacity,
      finished: cursor >= entries.length
    };
  }

  /* ---------- stage rendering (shared by Arena + Replay) ---------- */

  function bidBox(log, d, botIndex) {
    if (!d.current) {
      return '<div class="bid-box"><span class="bid-label">SEALED BID</span>' +
        '<span class="bid-value" style="color:var(--faint)">?</span>' +
        '<span class="bid-note">hidden until reveal</span></div>';
    }
    var e = d.current;
    var seat = seatOf(botIndex, e.leg);
    var bid = e.bids[seat];
    var note;
    if (bid === null || bid === undefined) {
      note = '<span class="bad">PASS</span><br>no bid submitted';
      return '<div class="bid-box"><span class="bid-label">BID</span>' +
        '<span class="bid-value" style="color:var(--faint)">—</span>' +
        '<span class="bid-note">' + note + '</span></div>';
    }
    if (!e.valid[seat]) {
      note = '<span class="bad">INVALID</span><br>' + esc(E.REASON_TEXT[e.bidReasons[seat]] || e.bidReasons[seat]);
    } else if (e.winnerSeat === seat) {
      note = '<span class="good">WINS +' + e.profit + ' pts</span><br>margin ' + (bid - e.cost) + ' over cost ' + e.cost;
    } else {
      note = 'valid · margin ' + (bid - e.cost) + '<br>beaten by lower bid / seat priority';
    }
    return '<div class="bid-box"><span class="bid-label">BID</span>' +
      '<span class="bid-value">' + bid + '</span>' +
      '<span class="bid-note">' + note + '</span></div>';
  }

  function botPanel(log, d, botIndex) {
    var meta = botMeta(log, botIndex);
    var seat = seatOf(botIndex, d.leg);
    var isWinner = d.current && d.current.winnerId === meta.id;
    var cap = d.capacity[botIndex];
    var pct = Math.round((cap / E.START_CAPACITY) * 100);
    return '<div class="bot-panel' + (isWinner ? ' winner' : '') + '" style="--bot:' + meta.color + '">' +
      '<span class="seat-tag' + (seat === 0 ? ' priority' : '') + '">Seat ' + (seat + 1) +
        (seat === 0 ? ' · tie priority' : '') + '</span>' +
      '<div class="bot-name"><span class="dot"></span>' + esc(meta.name) + '</div>' +
      '<div class="bot-tagline">' + esc(meta.tagline) + ' · ' + d.wins[botIndex] + ' orders won</div>' +
      '<div class="score-row"><span class="big-score">' + d.totals[botIndex] + '</span>' +
        '<span class="score-unit">PTS<br>TOTAL</span>' +
        '<span class="leg-score">leg ' + d.leg + ' score<br><b>' + d.legScores[botIndex] + ' pts</b></span></div>' +
      '<div class="cap-row"><span class="cap-label">CAPACITY</span>' +
        '<div class="cap-bar"><div class="cap-fill" style="width:' + pct + '%"></div></div>' +
        '<span class="cap-num">' + cap + '<small> / ' + E.START_CAPACITY + '</small></span></div>' +
      bidBox(log, d, botIndex) +
      '<span class="winner-flag">★ ORDER WINNER</span>' +
      '</div>';
  }

  function orderCard(log, d, cursor) {
    var e = d.shown;
    var title, kicker, verdict;
    if (d.finished) {
      kicker = 'Duel complete · both legs played';
      title = 'Final result';
    } else if (!d.current) {
      kicker = 'Leg 1 of 2 · seats: ' + esc(log.bots[0].name) + ' first';
      title = 'Order 1 / 30';
    } else {
      kicker = 'Leg ' + e.leg + ' of 2' + (e.leg === 2 ? ' · seats swapped' : '') +
        ' · order ' + (cursor) + ' of 60 revealed';
      title = 'Order ' + (e.index + 1) + ' / 30';
    }
    if (d.finished) {
      verdict = log.draw
        ? '<span><b>Draw ' + log.totals[0] + ' – ' + log.totals[1] + '.</b> ' +
          '<span class="dim">Equal totals after the seat swap.</span></span>'
        : '<span><b>' + esc(botMeta(log, log.winnerId === log.bots[0].id ? 0 : 1).name) +
          ' wins ' + Math.max(log.totals[0], log.totals[1]) + ' – ' +
          Math.min(log.totals[0], log.totals[1]) + '.</b> ' +
          '<span class="dim">Seed ' + esc(log.seed) + ' · log #' + esc(log.hash) + '</span></span>';
    } else if (!d.current) {
      verdict = '<span class="dim">Sealed bids are hidden. Press <b>Play</b> or <b>Step</b> ' +
        'to reveal order 1 — lowest valid bid wins, seat 1 takes ties.</span>';
    } else {
      var seatNames = d.current.leg === 1
        ? [log.bots[0].name, log.bots[1].name]
        : [log.bots[1].name, log.bots[0].name];
      verdict = '<span>' + esc(E.explainEntry(d.current, seatNames).verdict) + '</span>';
      if (cursor === 30) {
        verdict += '';
      }
    }
    var pips = '';
    for (var i = 0; i < 5; i++) pips += '<span class="pip' + (i < e.size ? ' on' : '') + '"></span>';
    var maxProfit = e.ceiling - e.cost;
    return '<div class="order-card">' +
      '<div class="order-kicker">' + kicker + '</div>' +
      '<div class="order-title">' + title + '</div>' +
      '<div style="color:var(--muted);font-size:12.5px">needs <b style="color:var(--text)">' +
        e.size + ' capacity unit' + (e.size === 1 ? '' : 's') + '</b></div>' +
      '<div class="pips">' + pips + '</div>' +
      '<div class="order-stats">' +
        '<div class="ostat"><div class="v">' + e.ceiling + '</div><div class="k">Ceiling</div></div>' +
        '<div class="ostat"><div class="v">' + e.cost + '</div><div class="k">Cost 3×' + e.size + '</div></div>' +
        '<div class="ostat"><div class="v" style="color:' + (maxProfit > 0 ? 'var(--green)' : 'var(--red)') + '">' +
          (maxProfit > 0 ? '+' + maxProfit : maxProfit) + '</div><div class="k">Max profit</div></div>' +
      '</div>' +
      '<div class="verdict">' + verdict + '</div>' +
      '</div>';
  }

  function renderStage(el, log, cursor) {
    var d = derive(log, cursor);
    el.innerHTML = '<div class="stage">' +
      botPanel(log, d, 0) + orderCard(log, d, cursor) + botPanel(log, d, 1) +
      '</div>';
    return d;
  }

  function renderStrip(el, log, cursor) {
    var metaA = botMeta(log, 0), metaB = botMeta(log, 1);
    var html = '<div class="strip-panel" style="--ca:' + metaA.color + ';--cb:' + metaB.color + '">';
    for (var leg = 1; leg <= 2; leg++) {
      var seatNames = leg === 1 ? metaA.name + ' seat 1' : metaB.name + ' seat 1';
      html += '<div class="strip-row"><div class="strip-label">LEG ' + leg +
        '<small>' + esc(seatNames) + (leg === 2 ? ' · swapped' : '') + '</small></div><div class="cells">';
      log.legs[leg - 1].entries.forEach(function (e) {
        var flat = (leg - 1) * 30 + e.index;
        var cls = 'cell';
        if (flat < cursor) {
          cls += e.winnerId === metaA.id ? ' won-a' : (e.winnerId === metaB.id ? ' won-b' : ' unwon');
        }
        if (flat === cursor - 1 || (cursor === 0 && flat === 0)) cls += ' current';
        html += '<button class="' + cls + '" data-jump="' + (flat + 1) + '" title="Leg ' + leg +
          ' order ' + (e.index + 1) + '">' + (e.index + 1) + '</button>';
      });
      html += '</div></div>';
    }
    html += '<div class="legend">' +
      '<span><span class="sw" style="background:' + metaA.color + '"></span>' + esc(metaA.name) + ' won</span>' +
      '<span><span class="sw" style="background:' + metaB.color + '"></span>' + esc(metaB.name) + ' won</span>' +
      '<span><span class="sw" style="background:#2a3352"></span>nobody won</span>' +
      '<span><span class="sw" style="background:#0a1020;border:1px solid var(--line)"></span>not yet revealed</span>' +
      '<span>Same 30 orders in both legs — only the seats (and tie priority) swap.</span></div></div>';
    el.innerHTML = html;
  }

  function entryRow(log, e, flat, cursor, revealAll) {
    var metaA = botMeta(log, 0), metaB = botMeta(log, 1);
    var bidA = e.bids[seatOf(0, e.leg)], bidB = e.bids[seatOf(1, e.leg)];
    var validA = e.valid[seatOf(0, e.leg)], validB = e.valid[seatOf(1, e.leg)];
    function fmtBid(bid, valid) {
      if (bid === null || bid === undefined) return 'pass';
      return valid ? String(bid) : bid + ' ✗';
    }
    var winner = e.winnerId === metaA.id ? metaA.name
      : (e.winnerId === metaB.id ? metaB.name : '—');
    var revealed = revealAll || flat < cursor;
    return '<tr class="clickable' + (flat === cursor - 1 ? ' current-row' : '') +
      '" data-jump="' + (flat + 1) + '">' +
      '<td class="strong">L' + e.leg + ' · #' + (e.index + 1) + '</td>' +
      '<td>size ' + e.size + '</td><td>ceil ' + e.ceiling + '</td><td>cost ' + e.cost + '</td>' +
      '<td>' + (revealed ? esc(metaA.name) + ' <b style="color:var(--text)">' + fmtBid(bidA, validA) + '</b>' : 'sealed') + '</td>' +
      '<td>' + (revealed ? esc(metaB.name) + ' <b style="color:var(--text)">' + fmtBid(bidB, validB) + '</b>' : 'sealed') + '</td>' +
      '<td class="strong">' + (revealed ? esc(winner) + (e.profit ? ' +' + e.profit : '') : '·') + '</td>' +
      '<td>' + (revealed ? esc(e.outcome.replace(/-/g, ' ')) : '') + '</td></tr>';
  }

  function renderLog(el, log, cursor, revealAll, onlyRevealed) {
    var entries = flatEntries(log);
    var rows = '';
    entries.forEach(function (e, flat) {
      if (onlyRevealed && flat >= cursor) return;
      rows += entryRow(log, e, flat, cursor, revealAll);
    });
    if (!rows) rows = '<tr><td colspan="8">No orders revealed yet — press Play or Step.</td></tr>';
    el.innerHTML = '<table><thead><tr><th>Order</th><th></th><th></th><th></th>' +
      '<th>Bid A</th><th>Bid B</th><th>Winner</th><th>Why</th></tr></thead><tbody>' +
      rows + '</tbody></table>';
    var current = el.querySelector('tr.current-row');
    if (current) el.scrollTop = Math.max(0, current.offsetTop - 90);
  }

  function seedHashHtml(log, showFinal) {
    // The arena hides the final score until the duel is fully revealed
    // (no spoilers); replay is for finished duels, so it always shows it.
    return 'seed <b>' + esc(log.seed) + '</b> · duel log <span class="mono">#' + esc(log.hash) + '</span>' +
      (showFinal ? ' · final <b>' + log.totals[0] + ' – ' + log.totals[1] + '</b>' : '');
  }

  /* ---------- Arena ---------- */

  var arena = { log: null, cursor: 0, timer: null };

  function arenaStop() {
    if (arena.timer) { clearInterval(arena.timer); arena.timer = null; }
    $('arena-play').textContent = '▶ Play';
  }
  function renderArena() {
    var d = renderStage($('arena-stage'), arena.log, arena.cursor);
    renderStrip($('arena-strip'), arena.log, arena.cursor);
    renderLog($('arena-log'), arena.log, arena.cursor, false, true);
    $('arena-seedhash').innerHTML = seedHashHtml(arena.log, d.finished);
    $('arena-progress').innerHTML = '<b>' + arena.cursor + ' / 60</b> orders · leg ' + d.leg;
    $('arena-scrub').value = arena.cursor;
    var banner = $('arena-final');
    if (d.finished) {
      banner.className = 'final-banner show';
      banner.textContent = arena.log.draw
        ? '🤝 Draw ' + arena.log.totals[0] + ' – ' + arena.log.totals[1] + ' · seed ' + arena.log.seed + ' · log #' + arena.log.hash
        : '🏆 ' + botMeta(arena.log, arena.log.winnerId === arena.log.bots[0].id ? 0 : 1).name +
          ' wins the duel ' + Math.max(arena.log.totals[0], arena.log.totals[1]) + ' – ' +
          Math.min(arena.log.totals[0], arena.log.totals[1]) +
          ' · seed ' + arena.log.seed + ' · log #' + arena.log.hash;
    } else {
      banner.className = 'final-banner';
      banner.textContent = '';
    }
    $('arena-back').disabled = arena.cursor <= 0;
    $('arena-step').disabled = arena.cursor >= 60;
  }
  function arenaNewDuel(seed, aId, bId, cursor) {
    arenaStop();
    arena.log = E.runDuel(seed, B.botById(aId), B.botById(bId));
    arena.cursor = Math.max(0, Math.min(60, cursor || 0));
    renderArena();
  }
  function arenaStep(delta) {
    arena.cursor = Math.max(0, Math.min(60, arena.cursor + delta));
    if (arena.cursor >= 60) arenaStop();
    renderArena();
  }

  /* ---------- Replay ---------- */

  var replay = { log: null, cursor: 0 };

  function renderReplay() {
    renderStage($('replay-stage'), replay.log, replay.cursor);
    renderStrip($('replay-strip'), replay.log, replay.cursor);
    renderLog($('replay-log'), replay.log, replay.cursor, true, false);
    $('replay-seedhash').innerHTML = seedHashHtml(replay.log, true);
    $('replay-progress').innerHTML = '<b>' + replay.cursor + ' / 60</b> orders';
    $('replay-scrub').value = replay.cursor;
    var box = $('replay-explain');
    if (replay.cursor === 0) {
      box.innerHTML = '<b>Replay ready.</b> <span class="who">Seed <b>' + esc(replay.log.seed) +
        '</b>, log <b>#' + esc(replay.log.hash) + '</b> — step forward and each order explains ' +
        'exactly why it was won or lost: lower bid, seat priority, a pass, or an invalid bid.</span>';
    } else {
      var e = flatEntries(replay.log)[replay.cursor - 1];
      var seatNames = e.leg === 1
        ? [replay.log.bots[0].name, replay.log.bots[1].name]
        : [replay.log.bots[1].name, replay.log.bots[0].name];
      var ex = E.explainEntry(e, seatNames);
      box.innerHTML = '<b>Leg ' + e.leg + ', order ' + (e.index + 1) + '</b> ' +
        '<span class="who">(size ' + e.size + ', ceiling ' + e.ceiling + ', cost ' + e.cost + '): ' +
        esc(ex.bids[0]) + '; ' + esc(ex.bids[1]) + '.</span><br><b>' + esc(ex.verdict) + '</b> ' +
        '<span class="who">Capacity after: ' + esc(seatNames[0]) + ' ' + e.capacityAfter[0] +
        ', ' + esc(seatNames[1]) + ' ' + e.capacityAfter[1] +
        ' · leg score ' + e.scoreAfter[0] + ' – ' + e.scoreAfter[1] + '.</span>';
    }
    $('replay-back').disabled = replay.cursor <= 0;
    $('replay-step').disabled = replay.cursor >= 60;
  }
  function replayLoad(seed, aId, bId, cursor) {
    replay.log = E.runDuel(seed, B.botById(aId), B.botById(bId));
    replay.cursor = Math.max(0, Math.min(60, cursor || 0));
    renderReplay();
  }
  function replayStep(delta) {
    replay.cursor = Math.max(0, Math.min(60, replay.cursor + delta));
    renderReplay();
  }

  /* ---------- Leaderboard ---------- */

  function runBoard() {
    var stats = {};
    B.BOTS.forEach(function (bot) {
      stats[bot.id] = { bot: bot, played: 0, w: 0, d: 0, l: 0, pts: 0, score: 0, conceded: 0 };
    });
    var matrix = {}; // matrix[aId][bId] = {w,d,l} from a's perspective
    B.BOTS.forEach(function (a) {
      matrix[a.id] = {};
      B.BOTS.forEach(function (b) { matrix[a.id][b.id] = { w: 0, d: 0, l: 0 }; });
    });
    var duelCount = 0;
    for (var i = 0; i < B.BOTS.length; i++) {
      for (var j = i + 1; j < B.BOTS.length; j++) {
        var a = B.BOTS[i], b = B.BOTS[j];
        BOARD_SEEDS.forEach(function (seed) {
          var log = E.runDuel(seed, a, b);
          duelCount++;
          var sa = stats[a.id], sb = stats[b.id];
          sa.played++; sb.played++;
          sa.score += log.totals[0]; sa.conceded += log.totals[1];
          sb.score += log.totals[1]; sb.conceded += log.totals[0];
          if (log.draw) {
            sa.d++; sb.d++; sa.pts += 1; sb.pts += 1;
            matrix[a.id][b.id].d++; matrix[b.id][a.id].d++;
          } else if (log.winnerId === a.id) {
            sa.w++; sb.l++; sa.pts += 3;
            matrix[a.id][b.id].w++; matrix[b.id][a.id].l++;
          } else {
            sb.w++; sa.l++; sb.pts += 3;
            matrix[b.id][a.id].w++; matrix[a.id][b.id].l++;
          }
        });
      }
    }
    var rows = B.BOTS.map(function (bot) { return stats[bot.id]; }).sort(function (x, y) {
      return y.pts - x.pts || (y.score / y.played) - (x.score / x.played) || y.w - x.w;
    });
    $('board-seeds').innerHTML = 'Fixed seed set <b>' + BOARD_SEEDS.join(', ') + '</b> · ' +
      duelCount + ' duels · every pair meets once per seed';
    var html = '<h2>Round-robin league</h2>' +
      '<p>Each pair plays one duel per seed. A duel already contains <b>both seat orders</b> ' +
      '(leg 2 swaps seats), so no separate home/away fixture is needed — seat priority is ' +
      'shared inside every duel. League points: <b>3 win · 1 draw · 0 loss</b>. ' +
      'Same seed set every run, so this table is identical on every load.</p>' +
      '<table><thead><tr><th>#</th><th>Bot</th><th>Played</th><th>W</th><th>D</th><th>L</th>' +
      '<th>Points</th><th>Avg score / duel</th><th>Total score</th><th>Conceded</th><th>Style</th></tr></thead><tbody>';
    rows.forEach(function (s, idx) {
      html += '<tr class="' + (idx === 0 ? 'rank-1' : '') + '">' +
        '<td class="strong">' + (idx === 0 ? '🏆 ' : '') + (idx + 1) + '</td>' +
        '<td class="strong"><span class="dot" style="--bot:' + s.bot.color + ';display:inline-block;width:11px;height:11px;vertical-align:-1px;margin-right:7px"></span>' +
          esc(s.bot.name) + '</td>' +
        '<td>' + s.played + '</td><td>' + s.w + '</td><td>' + s.d + '</td><td>' + s.l + '</td>' +
        '<td class="strong" style="font-size:17px">' + s.pts + '</td>' +
        '<td class="strong">' + (s.score / s.played).toFixed(1) + '</td>' +
        '<td>' + s.score + '</td><td>' + s.conceded + '</td>' +
        '<td>' + esc(s.bot.tagline) + '</td></tr>';
    });
    html += '</tbody></table>';
    $('board-panel').innerHTML = html;

    var m = '<h2 style="font-size:16px">Head-to-head (duel wins · draws · losses, row vs column, ' +
      BOARD_SEEDS.length + ' seeds)</h2><table><thead><tr><th></th>' +
      B.BOTS.map(function (bot) { return '<th>' + esc(bot.name) + '</th>'; }).join('') +
      '</tr></thead><tbody>';
    B.BOTS.forEach(function (a) {
      m += '<tr><td class="strong">' + esc(a.name) + '</td>' + B.BOTS.map(function (b) {
        if (a.id === b.id) return '<td style="color:var(--faint)">—</td>';
        var cell = matrix[a.id][b.id];
        var cls = cell.w > cell.l ? 'pos' : (cell.w < cell.l ? 'neg' : '');
        return '<td class="' + cls + '">' + cell.w + 'W · ' + cell.d + 'D · ' + cell.l + 'L</td>';
      }).join('') + '</tr>';
    });
    m += '</tbody></table>';
    $('board-matrix').innerHTML = m;
  }

  /* ---------- Version comparison ---------- */

  function categoryOf(entry, versionId, oppId) {
    if (entry.winnerId === versionId) return 'version';
    if (entry.winnerId === oppId) return 'opponent';
    return 'none';
  }
  function versionBid(entry, isVersionBotA) {
    // Version bot is always bot A in comparison duels.
    return entry.bids[seatOf(0, entry.leg)];
  }

  function runCompare() {
    var vx = B.versionById($('cmp-x').value);
    var vy = B.versionById($('cmp-y').value);
    var oppIds = [$('cmp-opp1').value, $('cmp-opp2').value, $('cmp-opp3').value];
    $('cmp-seeds').innerHTML = 'same seeds <b>' + COMPARE_SEEDS.join(', ') + '</b> for both versions';
    var totals = { x: 0, y: 0, xOpp: 0, yOpp: 0 };
    var record = { x: { w: 0, d: 0, l: 0 }, y: { w: 0, d: 0, l: 0 } };
    var perOpp = [];
    var changed = [];
    var comparedOrders = 0;

    oppIds.forEach(function (oppId) {
      var opp = B.botById(oppId);
      var row = { opp: opp, x: 0, y: 0, xOpp: 0, yOpp: 0, xw: 0, xd: 0, xl: 0, yw: 0, yd: 0, yl: 0 };
      COMPARE_SEEDS.forEach(function (seed) {
        var logX = E.runDuel(seed, vx.make(), opp);
        var logY = E.runDuel(seed, vy.make(), opp);
        row.x += logX.totals[0]; row.xOpp += logX.totals[1];
        row.y += logY.totals[0]; row.yOpp += logY.totals[1];
        totals.x += logX.totals[0]; totals.xOpp += logX.totals[1];
        totals.y += logY.totals[0]; totals.yOpp += logY.totals[1];
        [['x', logX, vx], ['y', logY, vy]].forEach(function (pair) {
          var key = pair[0], log = pair[1];
          if (log.draw) { record[key].d++; row[key + 'd']++; }
          else if (log.winnerId === pair[2].id) { record[key].w++; row[key + 'w']++; }
          else { record[key].l++; row[key + 'l']++; }
        });
        var ex = flatEntries(logX), ey = flatEntries(logY);
        for (var i = 0; i < ex.length; i++) {
          comparedOrders++;
          var cx = categoryOf(ex[i], vx.id, oppId);
          var cy = categoryOf(ey[i], vy.id, oppId);
          var px = cx === 'version' ? ex[i].profit : 0;
          var py = cy === 'version' ? ey[i].profit : 0;
          var ox = cx === 'opponent' ? ex[i].profit : 0;
          var oy = cy === 'opponent' ? ey[i].profit : 0;
          if (cx !== cy || px !== py || ox !== oy) {
            changed.push({
              opp: opp.name, seed: seed, leg: ex[i].leg, index: ex[i].index,
              size: ex[i].size, ceiling: ex[i].ceiling,
              xBid: versionBid(ex[i]), yBid: versionBid(ey[i]),
              cx: cx, cy: cy, px: px, py: py
            });
          }
        }
      });
      perOpp.push(row);
    });

    var diff = totals.x - totals.y;
    var verdict = diff > 0 ? vx.name + ' outscores ' + vy.name
      : (diff < 0 ? vy.name + ' outscores ' + vx.name : 'Dead level');
    function fmtCat(cat, profit, versionName, oppName) {
      if (cat === 'version') return versionName + ' wins +' + profit;
      if (cat === 'opponent') return oppName + ' wins';
      return 'nobody wins';
    }
    var html = '<div class="grid3">' +
      '<div class="panel" style="margin:0;text-align:center"><div style="color:var(--faint);font-size:11px;font-weight:800;letter-spacing:1.4px">VERSION X</div>' +
        '<div style="font-size:19px;font-weight:900;margin:4px 0">' + esc(vx.name) + '</div>' +
        '<div style="color:var(--muted);font-size:12.5px">' + esc(vx.note) + '</div>' +
        '<div style="font-size:46px;font-weight:900;line-height:1.15">' + totals.x + '</div>' +
        '<div style="color:var(--muted);font-size:13px">pts vs the 3 opponents · ' +
          record.x.w + 'W ' + record.x.d + 'D ' + record.x.l + 'L · conceded ' + totals.xOpp + '</div></div>' +
      '<div class="panel" style="margin:0;text-align:center;display:flex;flex-direction:column;justify-content:center">' +
        '<div style="color:var(--faint);font-size:11px;font-weight:800;letter-spacing:1.4px">SCORE DIFF (X − Y)</div>' +
        '<div style="font-size:46px;font-weight:900;line-height:1.15;color:' +
          (diff === 0 ? 'var(--text)' : (diff > 0 ? 'var(--green)' : 'var(--red)')) + '">' +
          (diff > 0 ? '+' : '') + diff + '</div>' +
        '<div style="color:var(--muted);font-size:13.5px;line-height:1.55"><b style="color:var(--text)">' +
          esc(verdict) + '</b><br>same 3 opponents, same ' + COMPARE_SEEDS.length +
          ' seeds (' + COMPARE_SEEDS.join(', ') + '), ' + (COMPARE_SEEDS.length * 3) +
          ' duels each</div></div>' +
      '<div class="panel" style="margin:0;text-align:center"><div style="color:var(--faint);font-size:11px;font-weight:800;letter-spacing:1.4px">VERSION Y</div>' +
        '<div style="font-size:19px;font-weight:900;margin:4px 0">' + esc(vy.name) + '</div>' +
        '<div style="color:var(--muted);font-size:12.5px">' + esc(vy.note) + '</div>' +
        '<div style="font-size:46px;font-weight:900;line-height:1.15">' + totals.y + '</div>' +
        '<div style="color:var(--muted);font-size:13px">pts vs the 3 opponents · ' +
          record.y.w + 'W ' + record.y.d + 'D ' + record.y.l + 'L · conceded ' + totals.yOpp + '</div></div>' +
      '</div>';

    html += '<div class="panel" style="margin-top:12px"><h2 style="font-size:16px">Per opponent (' +
      COMPARE_SEEDS.length + ' seeds each)</h2><table><thead><tr><th>Opponent</th>' +
      '<th>' + esc(vx.name) + ' score</th><th>record</th><th>' + esc(vy.name) + ' score</th><th>record</th><th>Diff X−Y</th></tr></thead><tbody>';
    perOpp.forEach(function (row) {
      var d = row.x - row.y;
      html += '<tr><td class="strong">' + esc(row.opp.name) + '</td>' +
        '<td class="strong">' + row.x + '</td><td>' + row.xw + 'W ' + row.xd + 'D ' + row.xl + 'L</td>' +
        '<td class="strong">' + row.y + '</td><td>' + row.yw + 'W ' + row.yd + 'D ' + row.yl + 'L</td>' +
        '<td class="' + (d > 0 ? 'pos' : (d < 0 ? 'neg' : '')) + '">' + (d > 0 ? '+' : '') + d + '</td></tr>';
    });
    html += '</tbody></table></div>';

    html += '<div class="panel"><h2 style="font-size:16px">Orders where the result changed — ' +
      changed.length + ' of ' + comparedOrders + ' compared</h2>' +
      '<p>Same seed, same opponent, same order: only the version under test differs. ' +
      'A changed order means the winner (or the profit) flipped between versions. ' +
      'Showing the first ' + Math.min(14, changed.length) + '.</p>' +
      '<div class="scrollbox" style="max-height:330px"><table><thead><tr><th>Opponent</th><th>Seed</th>' +
      '<th>Order</th><th>Size / ceiling</th><th>' + esc(vx.name) + '</th><th>' + esc(vy.name) + '</th></tr></thead><tbody>';
    changed.slice(0, 14).forEach(function (c) {
      html += '<tr><td class="strong">' + esc(c.opp) + '</td><td>' + c.seed + '</td>' +
        '<td>L' + c.leg + ' #' + (c.index + 1) + '</td><td>' + c.size + ' / ' + c.ceiling + '</td>' +
        '<td>bid ' + (c.xBid === null ? 'pass' : c.xBid) + ' → ' + esc(fmtCat(c.cx, c.px, 'X', c.opp)) + '</td>' +
        '<td>bid ' + (c.yBid === null ? 'pass' : c.yBid) + ' → ' + esc(fmtCat(c.cy, c.py, 'Y', c.opp)) + '</td></tr>';
    });
    if (!changed.length) html += '<tr><td colspan="6">No order changed — the versions played identically on these seeds.</td></tr>';
    html += '</tbody></table></div></div>';
    $('cmp-out').innerHTML = html;
  }

  /* ---------- Developer: export / import ---------- */

  function devMsg(text, kind) {
    var el = $('dev-msg');
    el.className = 'msg ' + (kind || 'info');
    el.textContent = text;
  }
  function exportJson() {
    return JSON.stringify(arena.log, null, 2);
  }
  function importJson(text) {
    var parsed;
    try {
      parsed = JSON.parse(text);
    } catch (err) {
      devMsg('Import failed: not valid JSON (' + err.message + ').', 'err');
      return false;
    }
    var result = E.validateLog(parsed);
    if (!result.ok) {
      devMsg('Import failed validation: ' + result.errors.join('; ') + '.', 'err');
      return false;
    }
    replay.log = result.log;
    replay.cursor = 0;
    renderReplay();
    devMsg('Imported duel seed ' + result.log.seed + ' (' + result.log.bots[0].name + ' vs ' +
      result.log.bots[1].name + ', final ' + result.log.totals[0] + ' – ' + result.log.totals[1] +
      '), log #' + result.log.hash + (result.log.hashMatches
        ? ' — hash matches the exported log.'
        : ' — WARNING: stored hash did not match; the log was edited after export, hash recomputed.') +
      ' Loaded into the Replay tab.', result.log.hashMatches ? 'ok' : 'err');
    return true;
  }

  /* ---------- wiring ---------- */

  function fillBotSelect(el, selectedId) {
    el.innerHTML = B.BOTS.map(function (bot) {
      return '<option value="' + bot.id + '"' + (bot.id === selectedId ? ' selected' : '') + '>' +
        esc(bot.name) + '</option>';
    }).join('');
  }
  function fillVersionSelect(el, selectedId) {
    el.innerHTML = B.VERSIONS.map(function (v) {
      return '<option value="' + v.id + '"' + (v.id === selectedId ? ' selected' : '') + '>' +
        esc(v.name) + '</option>';
    }).join('');
  }
  function showTab(name) {
    document.querySelectorAll('#tabs button').forEach(function (btn) {
      btn.classList.toggle('active', btn.getAttribute('data-tab') === name);
    });
    document.querySelectorAll('.view').forEach(function (view) {
      view.classList.toggle('active', view.id === 'view-' + name);
    });
  }
  function jumpHandler(getLog, setCursor) {
    return function (event) {
      var target = event.target.closest('[data-jump]');
      if (!target) return;
      arenaStop();
      setCursor(parseInt(target.getAttribute('data-jump'), 10));
    };
  }

  function init() {
    fillBotSelect($('arena-a'), 'taktik');
    fillBotSelect($('arena-b'), 'marge');
    fillBotSelect($('replay-a'), 'taktik');
    fillBotSelect($('replay-b'), 'marge');
    fillBotSelect($('cmp-opp1'), 'sprint');
    fillBotSelect($('cmp-opp2'), 'marge');
    fillBotSelect($('cmp-opp3'), 'roulette');
    fillVersionSelect($('cmp-x'), 'taktik-v1');
    fillVersionSelect($('cmp-y'), 'taktik-v2');

    $('dev-bots').innerHTML = B.BOTS.map(function (bot) {
      return '<div class="bot-card" style="--bot:' + bot.color + '"><h3>' + esc(bot.name) +
        '</h3><div class="tag">' + esc(bot.tagline) + '</div><p>' + esc(bot.blurb) + '</p></div>';
    }).join('');

    document.querySelectorAll('#tabs button').forEach(function (btn) {
      btn.addEventListener('click', function () { showTab(btn.getAttribute('data-tab')); });
    });

    $('arena-new').addEventListener('click', function () {
      arenaNewDuel(parseInt($('arena-seed').value, 10) || 0, $('arena-a').value, $('arena-b').value, 0);
    });
    $('arena-random').addEventListener('click', function () {
      var seed = Math.floor(Math.random() * 900000) + 1000;
      $('arena-seed').value = seed;
      arenaNewDuel(seed, $('arena-a').value, $('arena-b').value, 0);
    });
    ['arena-a', 'arena-b'].forEach(function (id) {
      $(id).addEventListener('change', function () {
        arenaNewDuel(parseInt($('arena-seed').value, 10) || 0, $('arena-a').value, $('arena-b').value, 0);
      });
    });
    $('arena-play').addEventListener('click', function () {
      if (arena.timer) { arenaStop(); return; }
      if (arena.cursor >= 60) arena.cursor = 0;
      $('arena-play').textContent = '⏸ Pause';
      arena.timer = setInterval(function () { arenaStep(1); }, parseInt($('arena-speed').value, 10));
      arenaStep(1);
    });
    $('arena-speed').addEventListener('change', function () {
      if (arena.timer) { arenaStop(); $('arena-play').click(); }
    });
    $('arena-step').addEventListener('click', function () { arenaStop(); arenaStep(1); });
    $('arena-back').addEventListener('click', function () { arenaStop(); arenaStep(-1); });
    $('arena-reset').addEventListener('click', function () { arenaStop(); arena.cursor = 0; renderArena(); });
    $('arena-scrub').addEventListener('input', function () {
      arenaStop(); arena.cursor = parseInt(this.value, 10); renderArena();
    });
    $('arena-to-replay').addEventListener('click', function () {
      replay.log = arena.log;
      replay.cursor = arena.cursor;
      $('replay-a').value = arena.log.bots[0].id;
      $('replay-b').value = arena.log.bots[1].id;
      $('replay-seed').value = arena.log.seed;
      renderReplay();
      showTab('replay');
    });
    $('arena-strip').addEventListener('click', jumpHandler(null, function (c) {
      arena.cursor = c; renderArena();
    }));
    $('arena-log').addEventListener('click', jumpHandler(null, function (c) {
      arena.cursor = c; renderArena();
    }));

    $('replay-load').addEventListener('click', function () {
      replayLoad(parseInt($('replay-seed').value, 10) || 0, $('replay-a').value, $('replay-b').value, 0);
    });
    $('replay-step').addEventListener('click', function () { replayStep(1); });
    $('replay-back').addEventListener('click', function () { replayStep(-1); });
    $('replay-start').addEventListener('click', function () { replay.cursor = 0; renderReplay(); });
    $('replay-end').addEventListener('click', function () { replay.cursor = 60; renderReplay(); });
    $('replay-scrub').addEventListener('input', function () {
      replay.cursor = parseInt(this.value, 10); renderReplay();
    });
    $('replay-strip').addEventListener('click', jumpHandler(null, function (c) {
      replay.cursor = c; renderReplay();
    }));
    $('replay-log').addEventListener('click', jumpHandler(null, function (c) {
      replay.cursor = c; renderReplay();
    }));

    $('board-run').addEventListener('click', runBoard);
    $('cmp-run').addEventListener('click', runCompare);
    ['cmp-x', 'cmp-y', 'cmp-opp1', 'cmp-opp2', 'cmp-opp3'].forEach(function (id) {
      $(id).addEventListener('change', runCompare);
    });

    $('dev-export').addEventListener('click', function () {
      $('dev-json').value = exportJson();
      devMsg('Exported Arena duel seed ' + arena.log.seed + ', log #' + arena.log.hash +
        ' (' + $('dev-json').value.length + ' chars). Copy it, download it, or re-import it below.', 'ok');
    });
    $('dev-download').addEventListener('click', function () {
      var blob = new Blob([exportJson()], { type: 'application/json' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = 'botarena-duel-seed-' + arena.log.seed + '-' + arena.log.hash + '.json';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 500);
      devMsg('Downloaded duel log seed ' + arena.log.seed + ', #' + arena.log.hash + '.', 'ok');
    });
    $('dev-import').addEventListener('click', function () {
      if (importJson($('dev-json').value)) showTab('replay');
    });
    $('dev-file').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function () {
        $('dev-json').value = String(reader.result || '');
        if (importJson($('dev-json').value)) showTab('replay');
      };
      reader.readAsText(file);
    });

    document.addEventListener('keydown', function (event) {
      var tag = (event.target && event.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      var active = document.querySelector('.view.active');
      if (!active) return;
      if (active.id === 'view-arena') {
        if (event.code === 'Space') { event.preventDefault(); $('arena-play').click(); }
        if (event.key === 'ArrowRight') { arenaStop(); arenaStep(1); }
        if (event.key === 'ArrowLeft') { arenaStop(); arenaStep(-1); }
      } else if (active.id === 'view-replay') {
        if (event.key === 'ArrowRight') replayStep(1);
        if (event.key === 'ArrowLeft') replayStep(-1);
      }
    });

    /* Deep links for screenshots / sharing a staged duel:
       ?shot=arena|replay|board|compare|dev&seed=42&a=taktik&b=marge&step=38 */
    var params = new URLSearchParams(window.location.search);
    var seed = parseInt(params.get('seed'), 10);
    if (!isFinite(seed)) seed = 42;
    var aId = B.botById(params.get('a')) ? params.get('a') : 'taktik';
    var bId = B.botById(params.get('b')) ? params.get('b') : 'marge';
    var step = parseInt(params.get('step'), 10);
    if (!isFinite(step)) step = 0;
    $('arena-a').value = aId; $('arena-b').value = bId; $('arena-seed').value = seed;
    $('replay-a').value = aId; $('replay-b').value = bId; $('replay-seed').value = seed;
    arenaNewDuel(seed, aId, bId, step);
    replayLoad(seed, aId, bId, step);
    runBoard();
    runCompare();
    var tab = params.get('shot') || params.get('tab') || 'arena';
    if (['arena', 'replay', 'board', 'compare', 'dev'].indexOf(tab) >= 0) showTab(tab);

    // Small handle for automated playtests.
    window.BotArenaApp = {
      arena: arena, replay: replay,
      arenaNewDuel: arenaNewDuel, replayLoad: replayLoad,
      runBoard: runBoard, runCompare: runCompare,
      importJson: importJson, exportJson: exportJson, showTab: showTab
    };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
