// built from tools/fishpool/harness/brain.js and bots.js by tools/online/build.js
(function(){var __m={};function require(n){return __m[n]}
__m['./brain']=(function(){var module={exports:{}},exports=module.exports;
// Shared bot "brain" for the Fish Pool: the calculations every smart archetype uses. Archetypes differ in HOW they weigh
// the results (bots.js), not in these tools. Adapted from tools/overnight/final/h3/brain.js (fight Monte Carlo, finish
// planner, card and gear points) plus the Tagged-aware fish value from tools/overnight/sims/tagged/h4. The spot logic is
// replaced by pool logic: which pool fish to cast at, how much a Lure is worth (best of the new fish it can reveal),
// the LURE 1 marker, Reserve, and every keyword (Brawler, Wild, Skittish, Tagged, Schooling, Bait Thief, Curious, Hungry).
'use strict';

module.exports = function makeBrain(ctx) {
  const TL = ctx.TL;
  const { DEF, GDEF, FDEF, FCDEF } = TL;
  const G = () => TL.G;
  const R = () => ctx.rnd();
  const sh = a => { for (let i = a.length - 1; i > 0; i--) { const j = R() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]] } return a };

  // ---------- card numbers, cached ----------
  const CS = {};
  const cs = id => CS[id] || (CS[id] = (() => { const d = DEF[id] || {}; return {
    id, reel: d.reel || 0, ten: d.tension || 0, drag: d.drag || 0, coin: d.coin || 0, cast: d.cast || 0, lure: d.lure || 0,
    reach: d.effect === 'net' ? (d.reach || 4) : 0, hat: d.effect === 'hat', extraPull: d.extraPull || 0, draw: d.draw || 0,
    untangle: !!d.untangle, cost: d.cost || 0 } })());
  const kw = (f, k) => !!(f && FDEF[f] && FDEF[f][k]);
  const isBrawl = f => kw(f, 'brawl');
  const isWild = f => kw(f, 'wild');
  // per-biome features that change what cards are worth
  const FEATC = {};
  const FEAT = () => { const b = G() ? G().biome : 'lake'; return FEATC[b] || (FEATC[b] = (() => {
    const real = Object.values(FDEF).filter(d => d.water === b && !['Junk', 'Not a fish'].includes(d.type));
    const copies = real.reduce((a, d) => a + (d.copies || 1), 0) || 1;
    const share = k => real.filter(d => d[k]).reduce((a, d) => a + (d.copies || 1), 0) / copies;
    const all = Object.values(FDEF).filter(d => d.water === b);
    const casts = all.flatMap(d => Array(d.copies || 1).fill(d.cast)).sort((x, y) => x - y);
    return { brawlShare: share('brawl'), wildShare: share('wild'), curiousShare: share('curious'), castP60: casts[Math.floor(casts.length * 0.6)] || 3, castMean: casts.reduce((a, x) => a + x, 0) / casts.length };
  })()) };
  const fightable = id => { const d = DEF[id]; return d && !d.untangle && TL.canPlay(d, 'fight') };
  const isFishCard = f => TL.isFish(f);

  // ---------- turn clock and the worth of $ ----------
  // own turns after this one (seat order is fixed; the current player is in round G.round)
  const turnsLeft = () => Math.max(0, G().rounds - G().round);
  const totalTurns = () => G().rounds;
  // $1 now, in VP: ~1.06 VP per $ at the 2nd shop of a 12-turn game (BALANCE.md), falling to 0 on the last turn.
  const dollarVP = (k = 1) => k * 1.06 * Math.min(1.1, turnsLeft() / 10);

  // ---------- the Fight deck as the player can know it ----------
  function fightPool() {
    const g = G();
    const all = Object.keys(FCDEF).map(k => FCDEF[k].value);
    const left = g.fightDeck.map(x => FCDEF[x].value);
    return { all, left };
  }
  function nextFlipSnap(fight, ten, line, n = 300) {
    const fp = fightPool(); const p = TL.P();
    const pile = p.deck.length ? p.deck : p.discard;
    if (!pile.length) return 1;
    let over = 0;
    for (let r = 0; r < n; r++) {
      const c = cs(pile[R() * pile.length | 0]); const np = (c.hat ? 0 : fight) + c.extraPull; let s = 0;
      const L = fp.left.slice();
      for (let k = 0; k < np; k++) { if (L.length) s += L.splice(R() * L.length | 0, 1)[0]; else s += fp.all[R() * fp.all.length | 0] }
      if (Math.max(0, ten + s + c.ten - c.drag) > line) over++;
    }
    return over / n;
  }

  // ---------- finishing a fish from hand ----------
  function planFinish(need, ten, line, handIds) {
    if (need <= 0) return [];
    const cards = handIds.filter(fightable).map(cs);
    const nets = cards.filter(c => c.reach > 0), others = cards.filter(c => c.reach === 0);
    const tryWith = (pool, target, net) => {
      const order = pool.slice().sort((a, b) => (a.ten - a.drag) - (b.ten - b.drag) || a.coin - b.coin || b.reel - a.reel);
      let t = ten, r = 0; const used = [];
      for (const c of order) {
        if (r >= target) break;
        const nt = Math.max(0, t + c.ten - c.drag); if (nt > line) continue;
        t = nt; r += c.reel; used.push(c);
      }
      if (r < target) return null;
      for (const c of used.slice().sort((a, b) => b.coin - a.coin || a.reel - b.reel)) {
        if (!c.coin) continue;
        const rest = used.filter(x => x !== c);
        if (rest.reduce((s, x) => s + x.reel, 0) < target) continue;
        let tt = ten, ok = true; for (const x of rest.slice().sort((a, b) => (a.ten - a.drag) - (b.ten - b.drag))) { tt = Math.max(0, tt + x.ten - x.drag); if (tt > line) { ok = false; break } }
        if (ok) used.splice(used.indexOf(c), 1);
      }
      const seq = used.sort((a, b) => (a.ten - a.drag) - (b.ten - b.drag)).map(c => c.id);
      if (net) { let tt = ten; for (const id of seq) { const c = cs(id); tt = Math.max(0, tt + c.ten - c.drag) } if (Math.max(0, tt + net.ten - net.drag) > line) return null; seq.push(net.id) }
      return seq;
    };
    let best = tryWith(others, need, null);
    for (const n of nets) { const s = tryWith(others, need - n.reel - n.reach, n); if (s && (!best || s.length < best.length)) best = s }
    return best;
  }
  function canFinish(need, ten, line, hand) {
    if (need <= 0) return true;
    let t = ten, r = 0, netBest = 0;
    const order = hand.slice().sort((a, b) => (a.ten - a.drag) - (b.ten - b.drag));
    for (const c of order) {
      if (c.reach) { netBest = Math.max(netBest, c.reach + c.reel); continue }
      const nt = Math.max(0, t + c.ten - c.drag); if (nt > line) continue; t = nt; r += c.reel; if (r >= need) return true;
    }
    return r + netBest >= need;
  }

  // ---------- Monte Carlo of a whole fight ----------
  // o: {f, dist, fight, reel, ten, line, hand:[ids], deck, discard, stop(t,need), trials, oracle, wild, brawl}
  function simFight(o) {
    const fp = fightPool();
    const wild = o.wild != null ? o.wild : isWild(o.f);
    const hand0 = wild ? [] : o.hand.filter(fightable).map(cs);   // Wild: nothing from hand, flips only
    const trials = o.trials || 30;
    const brawl = o.brawl != null ? o.brawl : isBrawl(o.f);
    if (brawl && !wild) return simBrawl(o, fp, hand0, trials);
    let land = 0, snap = 0;
    for (let t = 0; t < trials; t++) {
      let reel = o.reel, ten = o.ten; const hand = hand0.slice();
      let pile = o.oracle ? o.oracle.deckOrder.slice() : sh(o.deck.slice()), k = pile.length, usedDisc = false;
      const fv = o.oracle ? o.oracle.fightOrder.slice() : sh(fp.left.slice()); let fi = fv.length;
      let res = 0;
      for (let guard = 0; guard < 80; guard++) {
        const need = o.dist - reel;
        if (need <= 0) { res = 1; break }
        if (hand.length && canFinish(need, ten, o.line, hand)) { res = 1; break }
        if (ten > 0 && hand.length) {
          let bi = -1, bv = 0;
          for (let i = 0; i < hand.length; i++) { const c = hand[i]; if (c.reach) continue; const red = Math.min(ten, c.drag - c.ten); if (red > bv) { bv = red; bi = i } }
          if (bi >= 0 && bv >= 1) { const c = hand.splice(bi, 1)[0]; ten = Math.max(0, ten + c.ten - c.drag); reel += c.reel; continue }
        }
        if (o.stop && o.stop(ten, need)) { res = 0; break }
        if (k === 0) { if (false && !usedDisc && o.discard.length) {   // no reshuffle mid-turn
  pile = sh(o.discard.slice()); k = pile.length; usedDisc = true } else { res = 0; break } }
        const c = cs(pile[--k]); const np = (c.hat ? 0 : o.fight) + c.extraPull; let s = 0;
        for (let j = 0; j < np; j++) s += fi > 0 ? fv[--fi] : fp.all[R() * fp.all.length | 0];
        ten = Math.max(0, ten + s + c.ten - c.drag); reel += c.reel;
        if (ten > o.line) { res = 2; break }
        if (reel >= o.dist) { res = 1; break }
      }
      if (res === 1) land++; else if (res === 2) snap++;
      if (o.oracle) return { land: res === 1 ? 1 : 0, snap: res === 2 ? 1 : 0, cut: res === 0 ? 1 : 0 };
    }
    return { land: land / trials, snap: snap / trials, cut: 1 - (land + snap) / trials };
  }
  function brawlPick(need, ten, hand) {
    let bi = -1, bv = -1e9;
    for (let i = 0; i < hand.length; i++) {
      const c = hand[i];
      if (c.reach) { if (need - c.reel <= c.reach) { const v = 1000 - c.ten; if (v > bv) { bv = v; bi = i } } continue }
      if (!c.reel && !(c.drag > c.ten)) continue;
      const red = ten > 0 ? Math.min(ten, c.drag - c.ten) : 0;
      const v = (red >= 1 ? 100 + red * 10 : 0) + Math.min(c.reel, need) * 3 - Math.max(0, c.ten - c.drag) * 2 - c.coin * 0.5;
      if (v > bv) { bv = v; bi = i }
    }
    return bi;
  }
  function simBrawl(o, fp, hand0, trials) {
    let land = 0, snap = 0;
    for (let t = 0; t < trials; t++) {
      let reel = o.reel, ten = o.ten; const hand = hand0.slice();
      let pile = o.oracle ? o.oracle.deckOrder.slice() : sh(o.deck.slice()), k = pile.length, usedDisc = false;
      const fv = o.oracle ? o.oracle.fightOrder.slice() : sh(fp.left.slice()); let fi = fv.length;
      const pullN = n => { let s = 0; for (let j = 0; j < n; j++) s += fi > 0 ? fv[--fi] : fp.all[R() * fp.all.length | 0]; return s };
      let res = 0;
      for (let guard = 0; guard < 80; guard++) {
        const need = o.dist - reel;
        if (need <= 0) { res = 1; break }
        if (o.stop && o.stop(ten, need)) { res = 0; break }
        const bi = brawlPick(need, ten, hand);
        let c;
        if (bi >= 0) { c = hand.splice(bi, 1)[0]; ten = Math.max(0, ten + pullN(o.fight + c.extraPull) + c.ten - c.drag); reel += c.reel; if (c.reach && o.dist - reel <= c.reach) reel = o.dist }
        else {
          if (k === 0) { if (false && !usedDisc && o.discard.length) {   // no reshuffle mid-turn
  pile = sh(o.discard.slice()); k = pile.length; usedDisc = true } else { res = 0; break } }
          c = cs(pile[--k]); ten = Math.max(0, ten + pullN((c.hat ? 0 : o.fight) + c.extraPull) + c.ten - c.drag); reel += c.reel;
        }
        if (ten > o.line) { res = 2; break }
        if (reel >= o.dist) { res = 1; break }
      }
      if (res === 1) land++; else if (res === 2) snap++;
      if (o.oracle) return { land: res === 1 ? 1 : 0, snap: res === 2 ? 1 : 0, cut: res === 0 ? 1 : 0 };
    }
    return { land: land / trials, snap: snap / trials, cut: 1 - (land + snap) / trials };
  }

  // ---------- what a snap is worth (VP-equivalent) ----------
  // In the pool a fish that gets away stays in the pool (another angler may take it), so a snap or cut also gives the
  // fish to the next player: that is part of why the bots value landing.
  function snapValue(worth) {
    const g = G(), tl = Math.min(1, turnsLeft() / 10), d$ = dollarVP();
    const W = { aunt: 3 * d$, tale: 1, nest: 0.3, other: 0.3, spooked: 0.3 * worth, oldtimer: 3 * d$, holds: 0.25 * worth, grab: 0.25 * worth,
      allin: 0.2 * worth, bent: 0.4 * tl, foundlure: 2 * d$, leader: 1.5 * tl, shorelunch: 0.3, cooloff: 0.5, knot: 1.0 * tl, charm: 0.5 * tl };
    const deck = g.snapDeck.length ? g.snapDeck : g.snapDiscard;
    const avg = deck.length ? deck.reduce((s, id) => s + (W[id] != null ? W[id] : 0.3), 0) / deck.length : 0.3;
    const tangle = TL.P().gear.some(x => GDEF[x] && GDEF[x].noTangle) ? 0 : 1.6 * tl;
    return avg - tangle;
  }

  // ---------- card and gear worth, in "points" (dollars above a blank card), BALANCE.md's measured formula ----------
  const W0 = { reel: 2.5, cast: 1, lure: 1, drag: 0.4, ten: 1, coin: 1.8, draw: 1.8, text: 1 };
  // the bots' belief about Reserve (no formula exists; set from the value study, see RESULTS.md)
  const TEXTPTS = { reserve: ctx.reservePts != null ? ctx.reservePts : 2.0 };
  function cardPoints(id, w = W0) {
    const d = DEF[id]; if (!d) return 0;
    if (d.untangle) return -4;
    const CAST = [0, 1.1, 2.2, 2.5, 2.8, 3.1, 3.3, 3.5, 3.7, 3.9], LURE = [0, .55, .9, 1.1, 1.25, 1.35], TEN = [0, .7, 2.1, 3.3, 4.6, 6, 7.5];
    const F0 = FEAT();
    const t = Math.max(0, (d.tension || 0) - (d.drag || 0)), dl = Math.max(0, (d.drag || 0) - (d.tension || 0));
    const dragW = w.drag * (1 + 6 * F0.brawlShare), tenW = w.ten * (1 + 1.5 * F0.brawlShare);
    const F = (d.reel || 0) * w.reel + Math.min(dl, 4) * dragW - TEN[Math.min(t, 6)] * tenW;
    const lv = Math.min(d.lure || 0, 5);
    const lureP = Math.max(LURE[lv], F0.curiousShare * CAST[Math.min(lv, 9)]);
    const C = (CAST[Math.min(d.cast || 0, 9)] * w.cast) + (lureP * w.lure);
    const M = (d.coin || 0) * w.coin;
    const grp = [['F', F], ['C', C], ['M', M]].filter(x => x[1] > 0).sort((a, b) => b[1] - a[1]);
    let v = grp.length ? grp[0][1] : 0; for (const [k, x] of grp.slice(1)) v += x * (k === 'M' ? (grp[0][0] === 'F' ? .15 : .4) : .4);
    v += (d.draw || 0) * w.draw;
    v += w.text * ((d.reach ? 2.4 : 0) + ({ net: 2.4, easeoff: .3, headstart: 4, hat: 1 + 3 * F0.wildShare }[d.effect] || 0)
      + ({ scout: 0.6, peek: .6, draw1: 2.5, tidy: .8, reserve: w.reserve != null ? w.reserve : TEXTPTS.reserve }[d.onCast] || 0) + ({ trade: 1, gearsale: .4 }[d.onShop] || 0) + (d.onFight === 'draw1' ? 2.8 : 0));
    return v;
  }
  const deckIds = p => [...p.deck, ...p.discard, ...p.hand];
  const avgPoints = (p, w) => { const ids = deckIds(p); return ids.reduce((s, id) => s + cardPoints(id, w), 0) / Math.max(1, ids.length) };
  const GW0 = { line: 1.2, cast: 1.3, lure: 1.6, hand: 4, noTangle: 1.2, sell: 0.8, shop: 1.4 };
  function gearPoints(g, curLine, gw = GW0) {
    if (!g) return 0;
    const lureW = gw.lure === 0 ? 0 : Math.max(gw.lure, FEAT().curiousShare * gw.cast);
    return (g.line ? Math.max(0, g.line - curLine) * gw.line : 0) + (g.lineBonus || 0) * gw.line + (g.castBonus || 0) * gw.cast + (g.lureBonus || 0) * lureW
      + (g.handBonus || 0) * gw.hand + (g.noTangle ? gw.noTangle : 0) + (g.sellBonus ? gw.sell * g.sellBonus / 2 : 0) + (g.shopBonus ? gw.shop * g.shopBonus : 0) + (g.swap ? 0.5 * gw.hand : 0);
  }

  // ---------- the cast decision ----------
  // all subsets of castable hand cards (Reserve and Tidy are handled on their own), with no Cast-only card wasted
  function castSets(hand) {
    const idx = hand.map((id, i) => [id, i]).filter(([id]) => { const d = DEF[id]; return d && !d.untangle && (d.cast || d.lure) && d.onCast !== 'tidy' && d.onCast !== 'reserve' && TL.canPlay(d, 'cast') }).slice(0, 9);
    const seen = new Map();
    for (let m = 0; m < (1 << idx.length); m++) {
      let cast = 0, lure = 0; const ids = [];
      for (let b = 0; b < idx.length; b++) if (m & (1 << b)) { const c = cs(idx[b][0]); cast += c.cast; lure += c.lure; ids.push(idx[b][0]) }
      const key = cast + '/' + lure;
      const cost = ids.reduce((a, id) => { const c = cs(id); return a + c.reel * 0.8 + c.drag * 0.25 + c.coin * 1.2 - (DEF[id].onCast === 'draw1' ? 1 : 0) }, 0);
      const o = seen.get(key); if (!o || cost < o.cost) seen.set(key, { ids, cast, lure, cost });
    }
    // drop dominated (cast, lure) pairs: another set with >= cast and >= lure at <= cost
    const all = [...seen.values()];
    return all.filter(s => !all.some(t => t !== s && t.cast >= s.cast && t.lure >= s.lure && t.cost < s.cost - 1e-9));
  }
  const without = (hand, ids) => { const h = hand.slice(); for (const id of ids) { const i = h.indexOf(id); if (i >= 0) h.splice(i, 1) } return h };
  // the card a Bait Thief takes: the one least useful for this fight, counting its $
  function thiefCard(hand, d$ = dollarVP()) {
    let bi = -1, bv = 1e9;
    hand.forEach((id, i) => { const c = cs(id); const v = DEF[id].untangle ? -5 : c.reel + Math.max(0, c.drag - c.ten) * 0.6 - Math.max(0, c.ten - c.drag) * 0.5 + c.coin * d$ * 1.1 + (c.reach ? 2 : 0) + (c.draw ? 2 : 0); if (v < bv) { bv = v; bi = i } });
    return bi;
  }

  // Value of one fish for a given hand: land chance x worth + snap chance x snap value (+ Tagged $).
  function fishValue(bot, f, hand, trials, extra = {}) {
    const p = TL.P();
    let h = hand;
    if (kw(f, 'thief') && h.length) { const k = thiefCard(h); h = h.slice(); h.splice(k, 1) }
    const r = simFight({ f, dist: TL.distOf(f), fight: TL.fightOf(f), reel: 0, ten: 0, line: TL.lineOf(p), hand: h,
      deck: p.deck, discard: p.discard, stop: bot.simStop ? bot.simStop(f) : null, trials, oracle: extra.oracle });
    const wv = bot.worth(f);
    const tagB = r.land * (FDEF[f].tag || 0) * dollarVP(bot.dollarK || 1);
    // Schooling: leftover Reel may land a matching pool fish too (a rough bonus when one is there)
    const schoolB = kw(f, 'school') && G().pool.filter(x => x === f).length >= (extra.inPool ? 2 : 1) ? r.land * 0.35 * wv : 0;
    if (bot.fishScore) return { v: bot.fishScore(f, r, wv) + tagB + schoolB, r };
    return { v: r.land * wv + r.snap * snapValue(wv) + tagB + schoolB, r };
  }

  // The unseen fish (what a Lure can reveal). Fish sent to the bottom are known to be at the bottom, so the last
  // few swum-off fish are left out when the deck is big enough.
  function unseen(opt = {}) {
    const g = G();
    if (opt.oracle) return { order: g.fishDeck.slice().reverse() };   // top first
    const n = g.fishDeck.length, bottomKnown = Math.min(ctx.bottomed || 0, Math.max(0, n - 6));
    return { comp: g.fishDeck.slice(bottomKnown) };
  }

  // Expected best value when L Lures are still to spend: best of the current options and up to L new fish.
  // val(f, unspent) gives a fish's value for the current hand with that much Lure left (Curious).
  function lureMC(best0, L, valNew, opt = {}, samples = 24) {
    if (L <= 0) return best0;
    const u = unseen(opt);
    if (u.order) { let b = best0; for (let j = 0; j < Math.min(L, u.order.length); j++) b = Math.max(b, valNew(u.order[j], L - j - 1)); return b }
    const comp = u.comp; if (!comp.length) return best0;
    let tot = 0;
    for (let s = 0; s < samples; s++) {
      let b = best0; const used = new Set();
      for (let j = 0; j < Math.min(L, comp.length); j++) {
        let k; do { k = R() * comp.length | 0 } while (used.has(k)); used.add(k);
        b = Math.max(b, valNew(comp[k], L - j - 1));
      }
      tot += b;
    }
    return tot / samples;
  }

  // Score every way to fish this turn from the current state (cards already played count).
  // Returns sorted options {ids, mk, ev, kind}. kind: 'pool' (cast at pool index i), 'lure' (start luring),
  // 'res' (cast at reserved k), 'held' (Still Out There k), 'skip'.
  function castOptions(bot, opt = {}) {
    const g = G(), p = TL.P(), T = g.T, hand = p.hand.slice();
    const d$ = dollarVP(bot.dollarK || 1);
    const trials = bot.spotTrials || 18, dtr = bot.deckTrials || 8;
    const options = [{ kind: 'skip', ids: [], mk: 0, ev: bot.skipEV != null ? bot.skipEV : 0 }];
    const mkAvail = g.opt.marker !== 'off' && g.marker === g.cur && !g.markerUsed && !T.mk && !bot.noLure ? 1 : 0;
    const c0 = TL.castNow(), L0 = bot.noLure ? 0 : TL.lureLeft(), Lt0 = (T.lureSum || 0) + TL.lureBonus(p);
    const cache = new Map();
    const val = (f, rest, tr) => { const key = f + '|' + rest.slice().sort().join(','); let v = cache.get(key); if (v == null) { v = fishValue(bot, f, rest, tr || trials, { oracle: opt.oracle ? opt.oracle() : null, inPool: true }).v; cache.set(key, v) } return v };
    const need = f => TL.castNeed(f);
    const sets = castSets(hand);
    for (const s of sets) {
      const rest = without(hand, s.ids);
      const c = c0 + s.cast;
      for (const mk of mkAvail ? [0, 1] : [0]) {
        const L = bot.noLure ? 0 : L0 + s.lure + mk, Lt = Lt0 + s.lure + mk;
        const cost = s.ids.reduce((a, id) => a + cs(id).coin, 0) * d$ - s.ids.filter(id => DEF[id].onCast === 'draw1').length * 0.4 + (mk && g.opt.marker === 'used' ? 0.15 : 0);
        let best = -1e9, bestOpt = null;
        g.pool.forEach((f, i) => { if (c + (kw(f, 'curious') ? Lt : 0) < need(f)) return; const v = val(f, rest); if (v > best) { best = v; bestOpt = { kind: 'pool', i, f } } });
        p.reserved.forEach((r, k) => { if (r.turn === g.turnNo || c + (kw(r.fish, 'curious') ? Lt : 0) < need(r.fish)) return; const v = val(r.fish, rest) + 0.05; if (v > best) { best = v; bestOpt = { kind: 'res', k, f: r.fish } } });
        p.held.forEach((h, k) => { if (c < 1) return; const v = val(h.fish, rest) + 0.05; if (v > best) { best = v; bestOpt = { kind: 'held', k, f: h.fish } } });
        if (bestOpt) options.push({ ...bestOpt, ids: s.ids, mk, ev: best - cost, L });
        if (L >= 1 && g.fishDeck.length) {
          const b0 = Math.max(best, 0);
          const ev = lureMC(b0, L, (f, left) => c + (kw(f, 'curious') ? Lt : 0) >= need(f) ? val(f, rest, dtr) : 0, opt);
          if (ev > b0 + 0.05) options.push({ kind: 'lure', ids: s.ids, mk, ev: ev - cost, L });
        }
      }
    }
    return options.sort((a, b) => b.ev - a.ev);
  }

  // After the cards are played: the value of each target reachable right now, and of spending more Lure.
  function nowOptions(bot, opt = {}, extraL = 0) {
    const g = G(), p = TL.P(), T = g.T, hand = p.hand.slice();
    const trials = bot.pickTrials || 30, dtr = bot.deckTrials || 8;
    const c = TL.castNow(), L = bot.noLure ? 0 : TL.lureLeft() + extraL;
    const cache = new Map();
    const val = (f, tr) => { const key = f + '|' + (tr || trials); let v = cache.get(key); if (v == null) { v = fishValue(bot, f, hand, tr || trials, { oracle: opt.oracle ? opt.oracle() : null, inPool: true }).v; cache.set(key, v) } return v };
    const out = [];
    const rf = f => TL.reachFor(f) + (kw(f, 'curious') ? extraL : 0);
    g.pool.forEach((f, i) => { const reach = rf(f) >= TL.castNeed(f); out.push({ kind: 'pool', i, f, reach, v: reach ? val(f) : -1e9, raw: f }) });
    p.reserved.forEach((r, k) => { if (r.turn !== g.turnNo && rf(r.fish) >= TL.castNeed(r.fish)) out.push({ kind: 'res', k, f: r.fish, reach: true, v: val(r.fish) + 0.05 }) });
    p.held.forEach((h, k) => { if (c >= 1) out.push({ kind: 'held', k, f: h.fish, reach: true, v: val(h.fish) + 0.05 }) });
    const reach = out.filter(o => o.reach).sort((a, b) => b.v - a.v);
    const best = reach[0] || null;
    let cont = best ? best.v : 0;
    if (L >= 1 && g.fishDeck.length) cont = lureMC(Math.max(0, best ? best.v : 0), L, (f, left) => rf(f) >= TL.castNeed(f) ? val(f, dtr) : 0, opt);
    return { all: out, best, cont, L, val };
  }

  // A rough value of a pool fish to me on a later turn (for Reserve): sample next hands from my whole deck.
  function futureValue(bot, f, samples = 6) {
    const p = TL.P(), ids = deckIds(p).filter(id => id !== 'reserve'), hs = TL.handSize(p);
    let tot = 0;
    for (let s = 0; s < samples; s++) {
      const h = sh(ids.slice()).slice(0, hs);
      let cast = TL.castBonus(p), lure = TL.lureBonus(p);
      // play Cast cards cheapest first until the fish is reached
      const castCards = h.filter(id => cs(id).cast || cs(id).lure).sort((a, b) => cs(a).reel - cs(b).reel);
      const used = [];
      for (const id of castCards) { if (cast + (kw(f, 'curious') ? lure : 0) >= FDEF[f].cast) break; cast += cs(id).cast; lure += cs(id).lure; used.push(id) }
      if (cast + (kw(f, 'curious') ? lure : 0) < FDEF[f].cast) continue;
      tot += fishValue(bot, f, without(h, used), 6).v;
    }
    return tot / samples;
  }

  return { isBrawl, isWild, kw, brawlPick, FEAT, cs, fightable, isFishCard, totalTurns, turnsLeft, dollarVP, fightPool, nextFlipSnap, planFinish, canFinish, simFight, snapValue,
    cardPoints, avgPoints, gearPoints, deckIds, castSets, without, thiefCard, fishValue, castOptions, nowOptions, futureValue, lureMC, unseen, sh, W0, GW0, TEXTPTS };
};

;return module.exports})();
window.makeCRBots=(function(){var module={exports:{}},exports=module.exports;
// Fish Pool bot archetypes. One shared turn driver (the phases are fixed by the rules) calls each archetype's own POLICY
// for every real decision: Reserve, which cast cards, the LURE 1 marker, what to Lure away, which pool fish to cast at,
// Bait Thief discards, push or cut, snap gambles, Schooling, keep or sell, what to trim, what to buy, when to restock.
// Adapted from tools/overnight/final/h3/bots.js (spot logic replaced by pool logic). See README.md.
'use strict';
const makeBrain = require('./brain');

// Gambler settings: re-tuned for the Fish Pool with tune_gambler.js (see README.md / RESULTS.md).
const GAMBLER_DEFAULT = { pExp: 0.5, keepVP: 3, buy: 'reach' };   // best brief-style setting, same run
const SHARP_GAMBLER = { pExp: 1, keepVP: 3, buy: 'smart' };   // tune_gambler.js on the phase-1 game (out/tune_gambler_base.txt)
const ARCHETYPES = ['builder', 'gambler', 'sharpgambler', 'caster', 'brawler', 'runner', 'trophy', 'random', 'casual', 'boldbuilder', 'cautiousbuilder', 'oracle', 'lureblind', 'nolure', 'builder2', 'randshop'];

module.exports = function makeBots(ctx) {
  const TL = ctx.TL, act = ctx.act;
  const { DEF, GDEF, FDEF } = TL;
  const G = () => TL.G;
  const R = () => ctx.rnd();
  const B = makeBrain(ctx);
  const { cs, kw } = B;
  const isGearId = id => GDEF[id] && !DEF[id];

  // ======================= shared mechanics =======================
  const handIdx = (p, pred) => p.hand.findIndex(pred);
  function weakestIdx(p, except = -1, w) { let bi = -1, bv = 1e9; p.hand.forEach((id, i) => { if (i === except || DEF[id].untangle) return; const v = B.cardPoints(id, w); if (v < bv) { bv = v; bi = i } }); return [bi, bv] }
  function trimTarget(p, bot) {
    const t = handIdx(p, id => DEF[id].untangle); if (t >= 0) return t;
    const ids = B.deckIds(p); if (ids.length < 11) return -1;
    const castCards = ids.filter(id => cs(id).cast >= 2).length;
    let bi = -1, bv = 1e9;
    p.hand.forEach((id, i) => {
      const d = DEF[id]; if (d.kind !== 'starter' && !d.burnsOut) return;
      if (cs(id).cast >= 2 && castCards <= 4) return;
      const v = B.cardPoints(id, bot.w); if (v < bv) { bv = v; bi = i }
    });
    return bv < B.avgPoints(p, bot.w) - 0.3 ? bi : -1;
  }
  function resolvePrompts(bot) {
    const g = G(), T = g.T, p = TL.P();
    if (T.trashing) { const t = trimTarget(p, bot); t >= 0 ? act('trash', t) : act('trashCancel') }
    if (T.scout) {
      // look at the top fish card: keep it if it is a good fish (someone, maybe me, will see it next), else bottom it
      const top = g.fishDeck.at(-1), deck = g.fishDeck, avg = deck.reduce((s, f) => s + FDEF[f].vp, 0) / Math.max(1, deck.length);
      top && (!B.isFishCard(top) || FDEF[top].vp < avg) ? act('scoutBottom') : act('scoutKeep');
    }
    if (T.peek) { const top = p.deck.at(-1); top && (DEF[top].untangle || B.cardPoints(top, bot.w) < 3.5) ? act('peekToss') : act('peekKeep') }
    if (T.untangling != null) act('untangleCancel');
    if (T.reserving) act('reserveCancel');
  }
  function startOfTurn(bot) {
    const p = TL.P(); let guard = 0;
    if (p.lunch) { const [i, v] = weakestIdx(p, -1, bot.w); if (i >= 0 && v < 4) { act('lunchPick'); act('lunchSwap', i) } }
    if (bot.untangle !== false) {
      let ti;
      while ((ti = handIdx(p, id => DEF[id].untangle)) >= 0 && p.hand.length >= 3 && guard++ < 5) {
        const [pi, pv] = weakestIdx(p, ti, bot.w); if (pi < 0 || pv > 5) break;
        act('play', ti); act('untangle', pi);
        if (G().T.untangling != null) { act('untangleCancel'); break }
      }
    }
    guard = 0; let i;
    while ((i = handIdx(p, id => cs(id).draw > 0 && TL.canPlay(DEF[id], 'cast') && !cs(id).cast)) >= 0 && guard++ < 6) act('play', i);
    if (bot.trims && (i = handIdx(p, id => DEF[id].onCast === 'tidy')) >= 0 && trimTarget(p, bot) >= 0 && trimTarget(p, bot) !== i) { act('play', i); resolvePrompts(bot) }
    if (bot.cycleCast) { guard = 0; while ((i = handIdx(p, id => DEF[id].onCast === 'draw1' && !cs(id).cast && cs(id).reel <= 2 && !cs(id).coin)) >= 0 && guard++ < 4) act('play', i) }
  }

  // ---- Reserve: put a fish I can use later (and others want) on my Reserve card ----
  function maybeReserve(bot) {
    const g = G(), p = TL.P(), T = g.T;
    if (bot.noReserve || !g.pool.length || p.reserved.length || B.turnsLeft() < 1) return;
    const ri = handIdx(p, id => DEF[id].onCast === 'reserve' && TL.canPlayNow(DEF[id]));
    if (ri < 0) return;
    const castAll = TL.castNow() + p.hand.reduce((s, id) => s + (DEF[id].onCast !== 'reserve' ? cs(id).cast : 0), 0);
    const lureAll = TL.lureLeft() + p.hand.reduce((s, id) => s + cs(id).lure, 0);
    let bi = -1, bs = bot.reserveMin != null ? bot.reserveMin : 2.5;
    g.pool.forEach((f, i) => {
      if (!B.isFishCard(f) || FDEF[f].vp < 3) return;
      const fv = B.futureValue(bot, f);
      // reachable and good right now: just cast at it instead
      const now = castAll + (kw(f, 'curious') ? lureAll : 0) >= TL.castNeed(f) ? B.fishValue(bot, f, p.hand.filter(id => !cs(id).cast), 12).v : 0;
      const sc = fv * (kw(f, 'skittish') || g.opt.biomeRule === 'on' && TL.BDEFS[g.biome].rule === 'current' ? 1.15 : 1) + 0.15 * FDEF[f].vp;
      if (sc > bs && fv > now + 0.5) { bs = sc; bi = i }
    });
    if (bi < 0) return;
    act('play', ri);
    if (G().T.reserving) act('reserveAt', bi);
  }

  // ---- cast: cards, marker, Lure, target ----
  function oppValue(f) {   // how much the other anglers would like this fish (public information only)
    if (!B.isFishCard(f)) return 0;
    const d = FDEF[f]; return d.vp * (d.cast <= 4 ? 1 : 0.6);
  }
  function castPhase(bot, opt = {}) {
    const g = G(), p = TL.P();
    const options = B.castOptions(bot, opt);
    const best = options[0];
    if (!best || best.kind === 'skip') { act('skip'); return }
    // Lure is used right away: spend each card's Lure before the next card is played, and the marker's last
    const steps = best.ids.slice(); if (best.mk) steps.push('#marker');
    let no = null;
    for (const st of steps.length ? steps : ['#none']) {
    if (st === '#marker') act('marker'); else if (st !== '#none') { const i = p.hand.indexOf(st); if (i < 0) continue; act('play', i); resolvePrompts(bot) }
    for (let guard = 0; guard < 14; guard++) {
      no = B.nowOptions(bot, opt);
      // optional rule 'discard a card: Lure 1': worth it when another look beats the best fish by more than the card
      const T = g.T, dl = g.opt.discardLure;
      if (no.L < 1 && !bot.noLure && dl && dl !== 'off' && !(dl === 'once' && T.discLureN >= 1) && p.hand.length >= 2 && g.fishDeck.length && g.pool.length) {
        const k = B.thiefCard(p.hand), id = p.hand[k], cost = 0.4 + cs(id).coin * B.dollarVP() + cs(id).reel * 0.3;
        const no2 = B.nowOptions(bot, opt, 1);
        if (no2.cont - cost > (no.best ? no.best.v : 0) + 0.1) { act('discardLure'); act('discLure', k); continue }
      }
      if (!(no.L >= 1 && g.fishDeck.length && g.pool.length && no.cont > (no.best ? no.best.v : 0) + 0.1)) break;
      const keep = no.best && no.best.kind === 'pool' ? no.best.i : -1;
      const cands = no.all.filter(o => o.kind === 'pool' && o.i !== keep && !kw(o.f, 'wary'));
      if (!cands.length) break;
      const sc = o => (o.reach ? Math.max(0, o.v) : 0) - (bot.deny || 0) * oppValue(o.f);
      const tgt = cands.sort((a, b) => sc(a) - sc(b))[0];
      act('lure', tgt.i);
    }
    }
    no = B.nowOptions(bot, opt);
    // denial: spare Lure sends away the fish the others want most (not my target, not Lure I need for a Curious target)
    if (bot.deny && no.best && no.L >= 1 && g.fishDeck.length) {
      let spare = no.L;
      if (kw(no.best.f, 'curious')) spare = Math.min(spare, TL.castNow() + no.L - TL.castNeed(no.best.f));
      const deckAvg = g.fishDeck.reduce((s, f) => s + oppValue(f), 0) / Math.max(1, g.fishDeck.length);
      for (let k = 0; k < spare; k++) {
        const keep = no.best.kind === 'pool' ? no.best.i : -1;
        const c = no.all.filter(o => o.kind === 'pool' && o.i !== keep && !kw(o.f, 'wary') && oppValue(o.f) >= Math.max(4, deckAvg + 2)).sort((a, b) => oppValue(b.f) - oppValue(a.f))[0];
        if (!c) break;
        act('lure', c.i);
        no = B.nowOptions(bot, opt);
        if (!no.best) break;
      }
    }
    const b = no.best;
    if (!b || !(b.v > (bot.castFloor != null ? bot.castFloor : 0))) { act('skip'); return }
    if (b.kind === 'pool') act('castAt', b.i); else if (b.kind === 'res') act('castReserved', b.k); else act('held', b.k);
    if (g.phase !== 'fight') { ctx.softErrors.push('cast failed: ' + b.kind + ' ' + b.f); act('skip') }
  }

  // ---- fight ----
  function fightLoop(bot) {
    const g = G(), p = TL.P(), T = g.T; let guard = 0;
    while (guard++ < 120 && (g.phase === 'fight' || g.phase === 'snap')) {
      if (g.phase === 'snap') { snapPhase(bot); continue }
      if (T.thief) { const k = B.thiefCard(p.hand); act('thief', k < 0 ? 0 : k); continue }
      const f = T.fish, dist = TL.distOf(f), need = dist - T.reel, line = TL.lineOf(p);
      const H = p.hand;
      if (B.isWild(f)) {   // Wild: flip or cut only
        if (!p.deck.length) { act('cut'); break }
        bot.pushOn(f, need) ? act('flip') : act('cut');
        continue;
      }
      if (B.isBrawl(f)) {
        const bi = B.brawlPick(need, T.tension, H.map(id => B.fightable(id) ? cs(id) : { reel: 0, drag: 0, ten: 0, coin: 0, reach: 0 }));
        if (bi < 0 && !p.deck.length) { act('cut'); break }
        if (!bot.pushOn(f, need)) { act('cut'); break }
        bi >= 0 ? act('play', bi) : act('flip');
        continue;
      }
      let i = handIdx(p, id => { const c = cs(id); return B.fightable(id) && (c.draw || DEF[id].onFight === 'draw1') && Math.max(0, T.tension + c.ten - c.drag) <= line });
      if (i < 0) i = handIdx(p, id => DEF[id].effect === 'headstart' && T.tension <= 2 && B.fightable(id));
      if (i < 0) i = handIdx(p, id => DEF[id].effect === 'easeoff' && T.tension >= 6);
      if (i >= 0) { act('play', i); continue }
      const plan = B.planFinish(need, T.tension, line, H);
      if (plan) { for (const id of plan) { if (g.phase !== 'fight') break; const k = p.hand.indexOf(id); if (k >= 0) act('play', k) } if (g.phase === 'fight' && plan.length === 0) act('flip'); continue }
      if (T.tension > 0) {
        let bi = -1, bv = 0; H.forEach((id, k) => { const c = cs(id); if (!B.fightable(id) || c.reach) return; const red = Math.min(T.tension, c.drag - c.ten); if (red > bv) { bv = red; bi = k } });
        if (bi >= 0 && bv >= 1) { act('play', bi); continue }
      }
      if (!p.deck.length) { act('cut'); break }
      bot.pushOn(f, need) ? act('flip') : act('cut');
    }
  }
  function snapPhase(bot) {
    const g = G(), p = TL.P(), T = g.T;
    if (T.gearSnap) {
      const acc = p.gear.map((id, j) => [B.gearPoints(GDEF[id], TL.lineOf(p), bot.gw), j]).filter(([, j]) => GDEF[p.gear[j]].slot === 'Accessory').sort((a, b) => a[0] - b[0])[0];
      if (acc && acc[0] < B.gearPoints(TL.SDEF[T.gearSnap], TL.lineOf(p), bot.gw)) act('snapGear', acc[1]);
      act('snapNo'); return;
    }
    if (T.bent) bentPick();
    const s = T.snap, choice = TL.SDEF[s] && TL.SDEF[s].choice;
    if (choice && T.fish && bot.snapYes(s)) { act('snapYes'); if (g.phase === 'snap') act('snapNo') }
    else act('snapNo');
  }
  // Bent Hook: throw out a junk card (a Tangle) if there is one
  function bentPick() { const g = G(), p = TL.P(), T = g.T, arr = { h: p.hand, p: T.played, f: T.flipped, d: p.discard }; const c = TL.A.bentCodes().find(c => DEF[arr[c[0]][+c.slice(1)]].kind === 'junk'); if (c) act('bent', c) }
  function snapYesEV(s) {
    const g = G(), p = TL.P(), T = g.T, f = T.fish, need = TL.distOf(f) - T.reel, line = TL.lineOf(p);
    if (s === 'grab') return need <= 4;
    if (s === 'allin') { const pay = p.gear.filter(id => !(GDEF[id] && GDEF[id].starter)); if (need > 4 || !pay.length) return false; const cheap = Math.min(...pay.map(id => TL.gearPrice(GDEF[id]))); return this.worth(f) > cheap * B.dollarVP() + 0.5 }
    if (s === 'holds') { if (B.isWild(f)) return false; const k = p.hand.findIndex(id => DEF[id].drag); if (k < 0) return false; const h = p.hand.slice(); h.splice(k, 1); return !!B.planFinish(need, line, line, h) }
    return false;
  }

  // ---- landed (Schooling extras are always taken: a free fish) ----
  function landed(bot) {
    const g = G(); let guard = 0;
    while (g.phase === 'landed' && guard++ < 10) {
      const T = g.T;
      if (T.school != null) { bot.school === false ? act('schoolNo') : act('schoolYes'); continue }
      bot.keep(T.fish) ? act('keep') : act('sell');
    }
  }
  const keepEV = function (f) { const d = FDEF[f]; if (!d.vp) return false; return d.vp >= TL.sellOf(f) * B.dollarVP(this.dollarK || 1) };

  // ---- shop ----
  function payDebt() {
    const g = G(), p = TL.P(), T = g.T; let guard = 0;
    while (T.owe > 0 && guard++ < 20) {
      const c = TL.oweCodes(); if (!c.length) break;
      const card = x => typeof x === 'number' ? p.hand[x] : (x[0] === 'p' ? T.played : T.flipped)[+x.slice(1)];
      const best = c.map(x => [B.cardPoints(card(x)) / Math.max(1, DEF[card(x)].cost), x]).sort((a, b) => a[0] - b[0])[0][1];
      act('pay', best);
    }
  }
  function giveUps(bot) {
    const g = G(), p = TL.P();
    for (let k = p.reserved.length - 1; k >= 0; k--) {
      const r = p.reserved[k], age = Math.floor((g.turnNo - r.turn) / g.players.length);
      if (B.turnsLeft() === 0) continue;   // last turn: nothing to gain
      if (age >= (bot.giveUpAge || 3) && B.futureValue(bot, r.fish) < 1.5) act('giveUp', k);
    }
  }
  function swapGear(bot, gg) {
    const p = TL.P();
    return p.gear.map((x, j) => [B.gearPoints(GDEF[x], TL.lineOf(p), bot.gw), j]).filter(([, j]) => GDEF[p.gear[j]].slot === gg.slot).sort((a, b) => a[0] - b[0])[0][1];
  }
  function shop(bot) {
    const g = G(), p = TL.P(), T = g.T;
    payDebt();
    if (bot.trims) for (const kind of ['trade', 'tidy']) {
      const k = handIdx(p, id => DEF[id].onShop === kind); if (k < 0) continue;
      const t = trimTarget(p, bot); if (t < 0 || t === k) continue;
      const tid = p.hand[t]; act('play', k); if (T.trashing) { const j = p.hand.indexOf(tid); j >= 0 ? act('trash', j) : act('trashCancel') }
    }
    if (T.trashing) act('trashCancel');
    giveUps(bot);
    const gearRow = () => g.opt.shop === 'B' ? g.market.map((id, i) => [id, i]).filter(([id]) => isGearId(id)) : g.gearMarket.map((id, i) => [id, i]);
    if (bot.gearSale !== false) { const k = handIdx(p, id => DEF[id].onShop === 'gearsale'); if (k >= 0 && gearRow().some(([id]) => TL.gearPrice(GDEF[id]) - 1 <= TL.money() && bot.gearSurplus(GDEF[id]) > 0)) act('play', k) }
    let buys = 0; const maxB = bot.maxBuys || 3;
    for (let guard = 0; guard < 8 && buys < maxB; guard++) {
      const m = TL.money();
      const items = [];
      const gearOK = !TL.CONFIG.gearPerTurn || (T.gearN || 0) < TL.CONFIG.gearPerTurn;
      g.market.forEach((id, i) => {
        if (isGearId(id)) { if (!gearOK) return; const gg = GDEF[id], c = TL.gearPrice(gg), s = bot.gearSurplus(gg); if (s > 0 && c <= m) items.push({ t: 'gear', from: 'market', i, id, c, s }); return }
        const c = TL.priceOf(id), s = DEF[id] && DEF[id].toPile ? raffleS(bot, DEF[id]) : bot.tackleSurplus(id); if (s > 0 && c <= m) items.push({ t: 'tackle', i, id, c, s });
      });
      if (g.opt.shop !== 'B' && gearOK) g.gearMarket.forEach((id, i) => { const gg = GDEF[id], c = TL.gearPrice(gg), s = bot.gearSurplus(gg); if (s > 0 && c <= m) items.push({ t: 'gear', from: 'gearMarket', i, id, c, s }) });
      if (!items.length) {
        // nothing worth buying: pay $1 to restock (the shop never restocks for free)
        if (bot.restock !== false && !T.restocked && m >= TL.CONFIG.restockCost + (bot.restockMin != null ? bot.restockMin : 2) && B.turnsLeft() >= 2) { act('restock'); continue }
        break;
      }
      const left = maxB - buys; let bestSet = null, bestS = 0;
      const rec = (start, set, cost, sc) => { if (set.length && (sc > bestS || sc === bestS && bestSet && cost < bestSet.cost)) { bestS = sc; bestSet = { set: set.slice(), cost } } if (set.length >= left) return; for (let j = start; j < items.length; j++) { const it = items[j]; if (cost + it.c > m) continue; if (it.t === 'gear' && set.some(x => x.t === 'gear' && GDEF[x.id].slot === GDEF[it.id].slot)) continue; set.push(it); rec(j + 1, set, cost + it.c, sc + it.s); set.pop() } };
      rec(0, [], 0, 0);
      if (!bestSet) break;
      const it = bestSet.set.sort((a, b) => b.s - a.s)[0];
      if (it.t === 'tackle') act('buy', it.i);
      else {
        const gg = GDEF[it.id];
        it.from === 'market' ? act('buy', it.i) : act('gear', it.i);
        if (T.gearPick) act('gearSwap', swapGear(bot, gg));
        if (T.gearPick) act('gearCancel');
      }
      buys++;
    }
    act('end');
  }
  function raffleS(bot, d) {
    if (bot.gp && bot.gp.buy === 'none') return -1;
    return Math.max(0.02, 2 * ((d.vp || 0) - TL.priceOf(d.id) * B.dollarVP(1)));
  }
  function surplusFromPoints(bot, id) {
    const p = TL.P(); const tl = Math.max(0.1, Math.min(1, B.turnsLeft() / 8));
    const thr = Math.max(4.6, B.avgPoints(p, bot.w)) + (bot.barAdd || 0.4) + B.deckIds(p).length * 0.03;
    return (B.cardPoints(id, bot.w) - thr) * tl;
  }
  function gearSurplusStd(bot, gg) {
    const p = TL.P(), line = TL.lineOf(p), out = TL.gearOut(p, gg);
    const old = out && GDEF[out].starter ? null : out ? GDEF[out] : out === undefined ? p.gear.filter(x => GDEF[x].slot === gg.slot).map(x => GDEF[x]).sort((a, b) => B.gearPoints(a, line, bot.gw) - B.gearPoints(b, line, bot.gw))[0] : null;
    let lineNow = line; if (old && old.line) lineNow = TL.CONFIG.baseLine;
    const v = B.gearPoints(gg, lineNow, bot.gw) - (old ? B.gearPoints(old, lineNow, bot.gw) : 0);
    const tl = Math.max(0.1, Math.min(1, B.turnsLeft() / 10));
    return (v * (bot.gearMul || 1.3) - TL.gearPrice(gg) * 0.35) * tl;
  }
  // how much this bot wants Cast: more when its deck can't reach the biome's typical fish
  function castMult(p) {
    const target = B.FEAT().castP60 + 1 - TL.castBonus(p);
    const ids = B.deckIds(p); const perCard = ids.reduce((s, id) => s + cs(id).cast, 0) / Math.max(1, ids.length);
    return perCard * TL.handSize(p) * 0.8 < target ? (this && this.castHi || 1.4) : (this && this.castLo || 0.7);
  }

  // ======================= the turn driver =======================
  function smartTurn(bot) {
    const g = G();
    if (g.phase === 'cast') {
      startOfTurn(bot);
      if (bot.prep) bot.prep();
      maybeReserve(bot);
      castPhase(bot, bot.castOpt ? bot.castOpt() : {});
    }
    fightLoop(bot);
    if (g.phase === 'landed') landed(bot);
    if (g.phase !== 'shop') { ctx.softErrors.push('not at shop, phase ' + g.phase); return }
    shop(bot);
  }

  // ======================= the archetypes =======================
  const base = () => ({
    w: { ...B.W0 }, gw: { ...B.GW0 }, dollarK: 1, trims: true, cycleCast: true, maxBuys: 3, deny: 0.3,
    // builder knobs re-tuned for the Fish Pool with tune_builder.js (gear and Cast are worth more here than in the spot game)
    gearMul: 2, barAdd: 1.4, castHi: 2.6, castLo: 1.3,
    worth(f) { const d = FDEF[f]; return Math.max(d.vp, TL.sellOf(f) * B.dollarVP(this.dollarK)) },
    keep: keepEV, snapYes: snapYesEV,
    pushOn(f, need) {
      const p = TL.P(), T = G().T, line = TL.lineOf(p);
      if (B.nextFlipSnap(TL.fightOf(f), T.tension, line, 120) === 0) return true;
      const wv = this.worth(f);
      const r = B.simFight({ f, dist: TL.distOf(f), fight: TL.fightOf(f), reel: T.reel, ten: T.tension, line, hand: p.hand, deck: p.deck, discard: p.discard, trials: 40 });
      const ev = r.land * wv + r.snap * B.snapValue(wv) + r.land * (FDEF[f].tag || 0) * B.dollarVP();
      ctx.note('decision', Math.abs(ev) < 0.15 * Math.max(0.5, wv) ? 'close' : 'clear');
      return ev > (this.pushMargin || 0);
    },
    tackleSurplus(id) { return surplusFromPoints(this, id) },
    gearSurplus(gg) { return gearSurplusStd(this, gg) },
    prep() { this.w.cast = castMult.call(this, TL.P()) },
    turn() { smartTurn(this) },
  });

  const make = {
    builder: () => base(),
    builder2: () => base(),   // a second builder for parameter tests (aparams.builder2)
    // plays exactly like the builder but shops at random (about half the affordable items look good to it): with the
    // builder it measures how much the shop decisions matter (shop A vs B)
    randshop: () => Object.assign(base(), { tackleSurplus() { return R() - 0.5 }, gearSurplus() { return R() - 0.5 } }),

    // Risk-pusher: chases the biggest VP it can reach, never cuts, takes every snap gamble. Knobs: pExp, keepVP, buy.
    gambler: (prm = {}) => {
      const k = { ...GAMBLER_DEFAULT, ...prm };
      return Object.assign(base(), {
        trims: false, cycleCast: false, gp: k, deny: 0,
        worth(f) { return FDEF[f].vp || TL.sellOf(f) * 0.3 },
        fishScore(f, r, wv) { return wv * Math.pow(r.land, k.pExp) },
        skipEV: -1e9, castFloor: -1e9,
        keep(f) { const d = FDEF[f]; return d.vp >= k.keepVP || (d.vp > 0 && B.turnsLeft() <= 3) },
        snapYes() { return true },
        pushOn() { return true },
        prep() {},
        reserveMin: k.buy === 'smart' ? 2.5 : 4,
        tackleSurplus(id) {
          if (k.buy === 'none') return -1;
          if (k.buy === 'smart') return surplusFromPoints(this, id);
          const c = cs(id); const flashy = c.reel + (c.reel >= 4 ? 2 : 0) + (c.reel >= 6 ? 2 : 0);
          if (k.buy === 'reach') return Math.max(flashy - 2.5, c.cast >= 3 ? c.cast - 1.5 + c.reel * 0.5 : -1);
          return flashy - 2.5;
        },
        gearSurplus(gg) {
          if (k.buy === 'none') return -1;
          if (k.buy === 'smart') return gearSurplusStd(this, gg);
          if (k.buy === 'reach' && gg.castBonus) return gg.castBonus * 1.2 - (TL.castBonus(TL.P()) ? 2 : 0);
          return gg.line ? (gg.line - TL.lineOf(TL.P())) * 0.4 : -1;
        },
        get maxBuys() { return k.buy === 'one' ? 1 : 3 },
        get restock() { return k.buy === 'smart' || k.buy === 'reach' },
      });
    },
    sharpgambler: () => make.gambler(SHARP_GAMBLER),

    caster: () => Object.assign(base(), {
      w: { ...B.W0, cast: 2, lure: 2.5, reel: 1.6 }, gw: { ...B.GW0, cast: 2.2, lure: 1.8, line: 0.6 },
      worth(f) { const d = FDEF[f]; return Math.max(d.vp, TL.sellOf(f) * B.dollarVP(1)) * (1 + 0.08 * d.cast) },
      prep() {},
    }),
    brawler: () => Object.assign(base(), {
      w: { ...B.W0, drag: 1.2, ten: 1.4, cast: 0.6 }, gw: { ...B.GW0, line: 2, noTangle: 2, cast: 0.6 },
      worth(f) { const d = FDEF[f]; return Math.max(d.vp, TL.sellOf(f) * B.dollarVP(1)) * (1 + 0.15 * Math.max(0, TL.fightOf(f) - 1 + (B.isBrawl(f) ? 1 : 0))) },
      prep() {},
    }),
    runner: () => Object.assign(base(), {
      w: { ...B.W0, reel: 3.2, draw: 2.6, cast: 0.5, lure: 0.5 }, gw: { ...B.GW0, hand: 6, line: 1, cast: 0.8 },
      cycleCast: false,
      worth(f) { const d = FDEF[f]; return Math.max(d.vp, TL.sellOf(f) * B.dollarVP(1)) * (1 + 0.04 * TL.distOf(f)) },
      prep() {},
    }),
    // Trophy hunter (report only, never tune around it): keeps every real fish; values fish that would win an award.
    trophy: () => Object.assign(base(), {
      keep(f) { return FDEF[f].vp > 0 && B.isFishCard(f) },
      worth(f) {
        const g = G(), p = TL.P(), d = FDEF[f];
        let w = B.isFishCard(f) ? d.vp : TL.sellOf(f) * B.dollarVP(1);
        if (B.isFishCard(f)) for (const a of g.awards) {
          const others = g.players.filter(x => x !== p).map(x => TL.awardScore(x, a)).filter(x => x != null);
          const before = TL.awardScore(p, a); p.pile.push(f); const after = TL.awardScore(p, a); p.pile.pop();
          const top = others.length ? Math.max(...others) : -1e9;
          if (after != null && after > top && (before == null || before <= top)) w += TL.ADEF[a].vp * 0.4;
        }
        return w;
      },
    }),
    // a builder that puts no value on Lure when buying cards or gear
    lureblind: () => Object.assign(base(), { w: { ...B.W0, lure: 0 }, gw: { ...B.GW0, lure: 0 } }),
    // a builder that never spends Lure (no Lure, no marker) and doesn't value it: measures what the Lure action is worth
    nolure: () => Object.assign(base(), { noLure: true, deny: 0, w: { ...B.W0, lure: 0 }, gw: { ...B.GW0, lure: 0 } }),
    boldbuilder: () => Object.assign(base(), { pushMargin: -1e9, snapYes(s) { return true } }),
    cautiousbuilder: () => Object.assign(base(), {
      pushOn(f) { const T = G().T; return !(T.tension + TL.fightOf(f) * 1.45 + 1 > TL.lineOf(TL.P()) - 0.5) },
      simStop(f) { const line = TL.lineOf(TL.P()), fi = TL.fightOf(f); return (ten) => ten + fi * 1.45 + 1 > line - 0.5 },
    }),
    // Reference ceiling (cheats): sees the fish deck order, its own deck order and the Fight deck order.
    oracle: () => Object.assign(base(), {
      castOpt() { return { oracle: () => oracleInfo() } },
      pushOn(f) {
        const p = TL.P(), T = G().T, line = TL.lineOf(p);
        const r = B.simFight({ f, dist: TL.distOf(f), fight: TL.fightOf(f), reel: T.reel, ten: T.tension, line, hand: p.hand, deck: p.deck, discard: p.discard, trials: 1, oracle: oracleInfo() });
        if (r.land) return true;
        return r.snap ? B.snapValue(this.worth(f)) > 0 : false;
      },
    }),
    random: () => ({ turn: randomTurn }),
    casual: () => ({ turn: casualTurn }),
  };
  function oracleInfo() { const p = TL.P(), g = G(); return { deckOrder: p.deck.slice(), fightOrder: g.fightDeck.map(x => TL.FCDEF[x].value) } }

  // ======================= casual: a simple, sensible weak seat (the role "current" played before) =======================
  // Casts at the biggest-VP fish its hand can reach, Lures away fish it can't reach, finishes from hand, cuts when the
  // next flip looks dangerous, keeps fish of 3+ VP (all fish in the last 3 turns), buys the priciest card it can afford.
  function casualTurn() {
    const g = G(), p = TL.P(), T = g.T;
    let i, guard = 0;
    while ((i = handIdx(p, id => cs(id).draw > 0 && TL.canPlay(DEF[id], 'cast') && !cs(id).cast)) >= 0 && guard++ < 6) act('play', i);
    const castCards = () => p.hand.map((id, k) => [id, k]).filter(([id]) => { const d = DEF[id]; return (d.cast || d.lure) && !d.untangle && d.onCast !== 'reserve' && d.onCast !== 'tidy' });
    const allCast = TL.castNow() + castCards().reduce((s, [id]) => s + cs(id).cast, 0);
    const allLure = TL.lureLeft() + castCards().reduce((s, [id]) => s + cs(id).lure, 0) + (g.opt.marker !== 'off' && g.marker === g.cur && !g.markerUsed ? 1 : 0);
    const reach = f => allCast + (kw(f, 'curious') ? allLure : 0) >= TL.castNeed(f);
    let tgt = g.pool.filter(reach).sort((a, b) => FDEF[b].vp - FDEF[a].vp)[0];
    if (!tgt && allLure < 1) { act('skip') }
    else {
      // play cast cards until the target (or, with Lure, the best fish) is reachable
      for (const [id] of castCards().sort((a, b) => (cs(b[0]).cast + cs(b[0]).lure * (tgt ? 0 : 1)) - (cs(a[0]).cast + cs(a[0]).lure * (tgt ? 0 : 1)))) {
        if (tgt ? TL.canReach(tgt) : TL.lureLeft() >= 1) break;
        const k = p.hand.indexOf(id); if (k >= 0) act('play', k); resolvePrompts({ w: B.W0, bot: true });
      }
      if (g.opt.marker !== 'off' && g.marker === g.cur && !g.markerUsed && !T.mk && g.pool.some(f => !TL.canReach(f))) act('marker');
      for (let k = 0; k < 6 && TL.lureLeft() > 0 && g.fishDeck.length; k++) {
        const bad = g.pool.map((f, j) => [f, j]).filter(([f]) => (!TL.canReach(f) || !B.isFishCard(f)) && !kw(f, 'wary'));
        if (!bad.length || bad.length === g.pool.length && g.pool.length === 0) break;
        const best = g.pool.filter(f => TL.canReach(f)).sort((a, b) => FDEF[b].vp - FDEF[a].vp)[0];
        if (best && FDEF[best].vp >= 4) break;
        act('lure', bad[0][1]);
      }
      const opts = g.pool.map((f, j) => [f, j]).filter(([f]) => TL.canReach(f)).sort((a, b) => FDEF[b[0]].vp - FDEF[a[0]].vp);
      const rs = p.reserved.map((r, k) => [r, k]).filter(([r]) => r.turn !== g.turnNo && TL.canReach(r.fish));
      if (rs.length) act('castReserved', rs[0][1]);
      else if (p.held.length && TL.castNow() >= 1) act('held', 0);
      else if (opts.length) act('castAt', opts[0][1]);
      else act('skip');
    }
    guard = 0;
    while (guard++ < 120 && (g.phase === 'fight' || g.phase === 'snap')) {
      if (g.phase === 'snap') { if (T.gearSnap) { act('snapNo'); continue } if (T.bent) bentPick(); if (TL.SDEF[T.snap] && TL.SDEF[T.snap].choice && T.fish && T.snap === 'grab') { act('snapYes'); if (g.phase === 'snap') act('snapNo') } else act('snapNo'); continue }
      if (T.thief) { act('thief', B.thiefCard(p.hand)); continue }
      const f = T.fish, need = TL.distOf(f) - T.reel, line = TL.lineOf(p);
      if (!B.isWild(f) && !B.isBrawl(f)) { const plan = B.planFinish(need, T.tension, line, p.hand); if (plan && plan.length) { for (const id of plan) { if (g.phase !== 'fight') break; const k = p.hand.indexOf(id); if (k >= 0) act('play', k) } continue } }
      if (!B.isWild(f) && B.isBrawl(f)) { const bi = B.brawlPick(need, T.tension, p.hand.map(id => B.fightable(id) ? cs(id) : { reel: 0, drag: 0, ten: 0, coin: 0, reach: 0 })); if (bi >= 0 && T.tension + TL.fightOf(f) * 1.45 + 1 <= line) { act('play', bi); continue } }
      if ((!p.deck.length) || T.tension + TL.fightOf(f) * 1.45 + 1 > line) { act('cut'); break }
      act('flip');
    }
    guard = 0;
    while (g.phase === 'landed' && guard++ < 10) { if (T.school != null) { act('schoolYes'); continue } const d = FDEF[T.fish]; (d.vp >= 3 || (d.vp > 0 && B.turnsLeft() <= 3)) ? act('keep') : act('sell') }
    if (g.phase !== 'shop') { ctx.softErrors.push('casual: not at shop ' + g.phase); return }
    payDebt();
    for (let k = 0; k < 2; k++) {
      const m = TL.money();
      const tk = g.market.map((id, j) => [id, j]).filter(([id]) => !isGearId(id) && !(DEF[id] && DEF[id].toPile) && TL.priceOf(id) <= m && TL.priceOf(id) >= 2).sort((a, b) => TL.priceOf(b[0]) - TL.priceOf(a[0]))[0];
      const gr = (g.opt.shop === 'B' ? g.market.map((id, j) => [id, j, 'market']).filter(([id]) => isGearId(id)) : g.gearMarket.map((id, j) => [id, j, 'gearMarket']))
        .filter(([id]) => { const gg = GDEF[id]; return TL.gearPrice(gg) <= m && (TL.gearOut(p, gg) === null || (TL.gearOut(p, gg) && GDEF[TL.gearOut(p, gg)].starter)) && (gg.castBonus || gg.line) }).sort((a, b) => GDEF[b[0]].cost - GDEF[a[0]].cost)[0];
      if (gr && (!tk || GDEF[gr[0]].cost >= TL.priceOf(tk[0]))) { gr[2] === 'market' ? act('buy', gr[1]) : act('gear', gr[1]); if (T.gearPick) act('gearCancel') }
      else if (tk) act('buy', tk[1]);
      else break;
    }
    act('end');
  }

  // ======================= random legal play =======================
  function randomTurn() {
    const g = G(), p = TL.P(), T = g.T;
    const pickR = a => a[R() * a.length | 0];
    if (g.opt.marker !== 'off' && g.marker === g.cur && !g.markerUsed && R() < 0.5) act('marker');
    const castIds = B.sh(p.hand.filter(id => { const d = DEF[id]; return (d.cast || d.lure) && !d.untangle && d.onCast !== 'reserve' && d.onCast !== 'tidy' && TL.canPlay(d, 'cast') }));
    for (const id of castIds) { if (R() < 0.7) { act('play', p.hand.indexOf(id)); resolvePrompts({ w: B.W0 }) } }
    let guard = 0;
    while (TL.lureLeft() > 0 && g.pool.length && g.fishDeck.length && R() < 0.5 && guard++ < 6) act('lure', R() * g.pool.length | 0);
    const opts = g.pool.map((f, j) => ['castAt', j]).filter(([, j]) => TL.canReach(g.pool[j]));
    p.reserved.forEach((r, k) => { if (r.turn !== g.turnNo && TL.canReach(r.fish)) opts.push(['castReserved', k]) });
    if (opts.length && R() < 0.95) { const [nm, j] = pickR(opts); act(nm, j) } else act('skip');
    guard = 0;
    while (guard++ < 120 && (g.phase === 'fight' || g.phase === 'snap')) {
      if (g.phase === 'snap') {
        if (T.gearSnap) { act('snapNo'); continue }
        if (TL.SDEF[T.snap] && TL.SDEF[T.snap].choice && T.fish && R() < 0.5) { act('snapYes'); if (g.phase === 'snap') act('snapNo') } else act('snapNo');
        continue;
      }
      if (T.thief) { act('thief', R() * p.hand.length | 0); continue }
      const playable = p.hand.map((id, i) => [id, i]).filter(([id]) => B.fightable(id) && TL.canPlayNow(DEF[id]));
      const r = R();
      if (playable.length && r < 0.35) act('play', pickR(playable)[1]);
      else if (r < 0.45 || (!p.deck.length)) act('cut');
      else act('flip');
    }
    guard = 0;
    while (g.phase === 'landed' && guard++ < 10) { if (T.school != null) { R() < 0.5 ? act('schoolYes') : act('schoolNo'); continue } R() < 0.5 ? act('keep') : act('sell') }
    if (g.phase !== 'shop') { ctx.softErrors.push('random: not at shop ' + g.phase); return }
    payDebt();
    if (p.reserved.length && R() < 0.1) act('giveUp', 0);
    if (R() < 0.15 && TL.money() >= 1) act('restock');
    for (let k = 0; k < 3 && R() < 0.6; k++) {
      const m = TL.money(), aff = g.market.map((id, i) => [id, i]).filter(([id]) => (isGearId(id) ? TL.gearPrice(GDEF[id]) : TL.priceOf(id)) <= m);
      if (!aff.length) break; const [id, i] = pickR(aff); act('buy', i);
      if (T.gearPick) { const js = p.gear.map((x, j) => j).filter(j => GDEF[p.gear[j]].slot === GDEF[id].slot); act('gearSwap', pickR(js)) }
    }
    if (g.opt.shop !== 'B' && R() < 0.3) { const m = TL.money(), aff = g.gearMarket.map((id, i) => [id, i]).filter(([id]) => TL.gearPrice(GDEF[id]) <= m); if (aff.length) { const [id, i] = pickR(aff); act('gear', i); if (T.gearPick != null) { const js = p.gear.map((x, j) => j).filter(j => GDEF[p.gear[j]].slot === GDEF[id].slot); act('gearSwap', pickR(js)) } } }
    act('end');
  }

  return { make, ARCHETYPES, B };
};
module.exports.ARCHETYPES = ARCHETYPES;
module.exports.GAMBLER_DEFAULT = GAMBLER_DEFAULT;
module.exports.SHARP_GAMBLER = SHARP_GAMBLER;

;return module.exports})();
})();
