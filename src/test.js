// Tests automatiques : node src/test.js [parties]
// Intégrité du paquet sur des milliers de mains, équité du mélange, même graine = même partie,
// sauvegarde (aller-retour, corruption, version, reprise en cours de partie) et défi du jour.
global.F21_NO_SIM = true;
const F = require('./engine.js');
const { playRun } = require('./sim.js');

const RUNS = +process.argv[2] || 600;
let failed = 0;
const ok = (name, cond, detail) => { console.log(`${cond ? 'ok  ' : 'ÉCHEC'} ${name}${detail ? ' · ' + detail : ''}`); if (!cond) failed++; };

/* ---------- 1. Intégrité du paquet ---------- */
// À chaque action : identifiants de cartes uniques dans le paquet, pioche sans doublon, pioche ⊆ paquet,
// carte jamais à la fois dans la pioche et déjà tirée, cartes en main présentes dans le paquet.
const DECKS = Object.keys(F.DECKS);
let hands = 0, steps = 0;
const problems = [];
function checkZones(run, step) {
  steps++;
  if (step === 'deal') hands++;
  const bad = msg => { if (problems.length < 10) problems.push(`graine ${run.seed} ${run.deckId} ante ${run.ante} [${step}] : ${msg}`); };
  const ids = run.deck.map(c => c.id);
  const deckIds = new Set(ids);
  if (deckIds.size !== ids.length) bad('carte en double dans le paquet');
  const uids = run.charms.map(c => c.uid);
  if (new Set(uids).size !== uids.length) bad('porte-bonheur en double');
  if (run.drawPile && !['shop', 'select'].includes(run.phase)) {
    const pile = run.drawPile.map(c => c.id);
    if (new Set(pile).size !== pile.length) bad('carte en double dans la pioche');
    for (const id of pile) {
      if (!deckIds.has(id)) { bad(`carte ${id} dans la pioche mais plus dans le paquet`); break; }
      if (run.usedIds && run.usedIds.has(id)) { bad(`carte ${id} dans la pioche ET déjà tirée`); break; }
    }
  }
  // Main en cours seulement : après le calcul, une carte en Verre brisée reste affichée jusqu'à la donne suivante.
  if (step === 'deal' || step === 'act') for (const h of run.hands || []) for (const c of h.cards) {
    if (!deckIds.has(c.id) && !c.temp) { bad(`carte ${c.id} en main mais absente du paquet`); break; }
  }
}
const t0 = Date.now();
let runs = 0;
for (let i = 0; i < RUNS; i++) { playRun(9000 + i, DECKS[i % DECKS.length], i % 3, checkZones); runs++; }
ok('intégrité du paquet', problems.length === 0, `${runs} parties, ${hands} mains, ${steps} vérifications, ${((Date.now() - t0) / 1000).toFixed(1)} s`);
problems.forEach(p => console.log('     ' + p));
ok('assez de mains jouées', hands >= 10000, `${hands} mains`);

/* ---------- 2. Mélange équitable ---------- */
// 24 000 mélanges d'un paquet de 4 cartes : chaque ordre (24) doit tomber près de 1 000.
// Khi² au-dessus de 41,6 (23 degrés de liberté) = biais (p < 0,01).
{
  const rng = F.newRun({ seed: 424242 }).rng, counts = {};
  for (let k = 0; k < 24000; k++) { const o = F.shuffle([0, 1, 2, 3], rng).join(''); counts[o] = (counts[o] || 0) + 1; }
  const chi = Object.values(counts).reduce((s, n) => s + (n - 1000) ** 2 / 1000, 0);
  ok('mélange équitable', Object.keys(counts).length === 24 && chi < 41.6, `khi² ${chi.toFixed(1)}`);
}

/* ---------- 3. Même graine = même partie ---------- */
{
  const a = playRun(777, 'rouge', 0).run, b = playRun(777, 'rouge', 0).run;
  ok('même graine, même partie', F.save(a) === F.save(b), `ante ${a.ante}`);
  const c = playRun(778, 'rouge', 0).run;
  ok('autre graine, autre partie', F.save(a) !== F.save(c));
}

/* ---------- 4. Sauvegarde ---------- */
{
  const a = F.newRun({ seed: 12345 });
  const s1 = F.save(a), b = F.load(s1);
  ok('sauvegarde : aller-retour', b && b.seed === 12345 && b.deck.length === a.deck.length && b.rng() === F.load(s1).rng());
  ok('sauvegarde : fichier tronqué refusé', F.load(s1.slice(0, 40)) === null);
  ok('sauvegarde : version plus récente refusée', F.load(JSON.stringify(Object.assign(JSON.parse(s1), { v: F.SAVE_VERSION + 1 }))) === null);
  ok('sauvegarde : version 1 (12 tables) refusée', F.load(JSON.stringify(Object.assign(JSON.parse(s1), { v: 1 }))) === null);
  const miss = JSON.parse(s1); delete miss.tags; delete miss.stats.blackjacks; delete miss.daily;
  const c = F.load(JSON.stringify(miss));
  ok('sauvegarde : champs manquants complétés', c && Array.isArray(c.tags) && c.stats.blackjacks === 0 && c.daily === null);
  // Reprise : sauvegarder puis recharger à chaque début de table et en boutique (là où le jeu sauvegarde)
  // doit donner exactement la même partie que sans interruption.
  let same = 0; const seeds = [31, 32, 33, 34, 35];
  for (const sd of seeds) {
    const plain = playRun(sd, 'rouge', 0).run;
    const resumed = playRun(sd, 'rouge', 0, (run, step) => ((step === 'select' || step === 'shop') ? F.load(F.save(run)) : null)).run;
    if (F.save(plain) === F.save(resumed)) same++;
  }
  ok('sauvegarde : reprise identique à la partie continue', same === seeds.length, `${same}/${seeds.length} graines`);
}

/* ---------- 5. Défi du jour et graines ---------- */
{
  const d1 = F.dailySeed('2026-12-02');
  ok('défi du jour : graine stable', d1 === F.dailySeed('2026-12-02') && d1 !== F.dailySeed('2026-12-03'), F.seedCode(d1));
  ok('graine : code ↔ nombre', F.parseSeed(F.seedCode(d1)) === d1 && F.parseSeed(F.seedCode(0xffffffff)) === 0xffffffff
    && F.parseSeed('ZZZZZZZZ') === null && F.parseSeed('a b') === null && F.parseSeed('') === null);
}

console.log(failed ? `\n${failed} test(s) en échec` : '\nTout est bon');
process.exit(failed ? 1 : 0);
