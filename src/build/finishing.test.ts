import { describe, expect, it } from 'vitest';
import { buildModel } from '../model';
import { THIN_SHEET, defaultParams } from '../params';
import type { Part } from '../model/types';
import { finalFrac } from './units';
import { containers, DOMINO_FLOZ, DYE, DYE_BUY_RE, endGrainAreaIn2, EPOXY_BUY_RE, EPOXY_COVERAGE, EPOXY_RESIN_PARTS, EPOXY_SYSTEM, epoxyTimeFactor, finishAreas, finishMaterial, finishingSchedule, GLUE_FLOZ_PER_FT2, glueEpoxyFlOz, glueJointEstimates, showRuleOf, surfaceAreaIn2, VARNISH_COVERAGE } from './finishing';

// D-73: this file's numbers are the EXTREME weather spec (epoxy saturation coat on all the plywood, marine varnish, an okoume thin sheet); the Standard spec is tested in weather-spec.test.ts.
// The thin sheet follows the weather here (D-80: 6 mm okoume under Extreme); the default is now the 5 mm white oak plywood as bought in both specs (2026-10-24).
const p = { ...defaultParams(), weatherSpec: 1, thinSheetMaterial: THIN_SHEET.followWeather };
const parts = buildModel(p);
const sched = finishingSchedule(parts, p);
const pLettered = { ...p, storageLidLettering: 1 };
const partsLettered = buildModel(pLettered);
const lettered = finishingSchedule(partsLettered, pLettered); // the lid lettering on: the engrave step is back

describe('surface area of a geometry', () => {
  it('box: 2(ab + bc + ca)', () => {
    expect(surfaceAreaIn2({ type: 'box', size: [1, 2, 3] })).toBeCloseTo(22, 9);
  });
  it('extrusion: 2 x outline area + perimeter x depth, less the holes', () => {
    const sq: [number, number][] = [[0, 0], [2, 0], [2, 2], [0, 2]];
    expect(surfaceAreaIn2({ type: 'extrusion', outline: sq, depth: 3 })).toBeCloseTo(2 * 4 + 8 * 3, 9);
    const hole: [number, number][] = [[0.5, 0.5], [0.5, 1.5], [1.5, 1.5], [1.5, 0.5]];
    // The hole removes 2 x 1 of face and adds 4 x 3 of wall.
    expect(surfaceAreaIn2({ type: 'extrusion', outline: sq, holes: [hole], depth: 3 })).toBeCloseTo(2 * 3 + 12 * 3, 9);
  });
  it('mesh: sum of the triangle areas (indexed or not)', () => {
    const positions = [0, 0, 0, 2, 0, 0, 2, 2, 0, 0, 2, 0];
    expect(surfaceAreaIn2({ type: 'mesh', positions, indices: [0, 1, 2, 0, 2, 3] })).toBeCloseTo(4, 9);
    expect(surfaceAreaIn2({ type: 'mesh', positions: [0, 0, 0, 3, 0, 0, 0, 4, 0] })).toBeCloseTo(6, 9);
  });
  it('sweep: the strip around its centerline', () => {
    // A 10" straight strip 2" wide, 0.5" thick.
    expect(surfaceAreaIn2({ type: 'sweep', path: [[0, 0], [10, 0]], width: 2, thickness: 0.5, plies: 1 })).toBeCloseTo(2 * 10 * 2.5 + 2 * 2 * 0.5, 9);
  });
});

describe('finishing areas', () => {
  const a = sched.areas;
  it('are positive and cover only oak and okoume', () => {
    expect(a.oakFt2).toBeGreaterThan(20);
    expect(a.okoumeFt2).toBeGreaterThan(20);
    expect(a.oakEndGrainFt2).toBeGreaterThan(0);
    expect(a.oakEndGrainFt2).toBeLessThan(a.oakFt2 / 4);
    expect(a.totalFt2).toBeCloseTo(a.oakFt2 + a.okoumeFt2, 9);
    expect(a.gross.totalFt2).toBeCloseTo(a.glued.totalFt2 + a.totalFt2, 9);
    const byId = new Map(parts.map((x) => [x.id, x]));
    for (const id of Object.keys(a.byPart)) {
      const x = byId.get(id)!;
      expect(['lumber', 'bentlam', 'sheet'], id).toContain(x.kind);
      expect(x.material.toLowerCase(), id).toMatch(/oak|okoume/);
    }
  });

  it('leave out purchased, metal, printed and reference parts', () => {
    for (const x of parts) {
      if (x.kind === 'purchased' || x.kind === 'metal' || x.kind === 'printed' || x.group === 'reference') expect(finishMaterial(x), x.id).toBeUndefined();
    }
    expect(a.byPart['wheel-FL']).toBeUndefined();
    expect(a.byPart['axle-R']).toBeUndefined();
    expect(a.byPart['lamp-clip']).toBeUndefined();
    expect(a.byPart['storage-hinge-L']).toBeUndefined();
  });

  it('okoume area is roughly twice the sheet-part face areas (two faces plus the thin edges)', () => {
    const sheets = parts.filter((x) => x.kind === 'sheet' && /okoume|plywood/i.test(x.material));
    expect(sheets.length).toBeGreaterThanOrEqual(8); // D-120: 8 (the seat back is solid oak, not sheet); D-118: 9 (the box walls are solid oak, not sheet; was 10)
    const faces = sheets.reduce((s, x) => s + (x.stock!.w * x.stock!.l) / 144, 0);
    // The bounding-box face over-states the curved webs (sheer), so the real (gross) area sits somewhat under 2x.
    expect(a.gross.okoumeFt2 / (2 * faces)).toBeGreaterThan(0.6);
    expect(a.gross.okoumeFt2 / (2 * faces)).toBeLessThan(1.05);
    // Exact for the deck: two faces + the edge band.
    const deck = parts.find((x) => x.id === 'deck')!;
    expect(a.byPart['deck'] * 144).toBeGreaterThan(2 * deck.stock!.w * deck.stock!.l * 0.9);
    expect(a.byPart['deck'] * 144).toBeLessThan(2 * deck.stock!.w * deck.stock!.l * 1.06);
  });

  it('total wood surface is plausible for a 24 x 60 inch sled (D-20 guessed 60-70 ft2; gross incl. glued faces is higher)', () => {
    expect(a.gross.totalFt2).toBeGreaterThan(60);
    expect(a.gross.totalFt2).toBeLessThan(130);
    expect(a.totalFt2).toBeLessThan(a.gross.totalFt2);
  });

  it('take the glued lamination contacts off BOTH parts, not just one', () => {
    // side-L-chine (1.5" band, 58.75" long) is glued full-face to side-L-web.
    const chine = a.detail['side-L-chine'];
    const web = a.detail['side-L-web'];
    const band = (1.5 * 58.75) / 144;
    expect(chine.gluedFt2).toBeGreaterThanOrEqual(band - 1e-6); // the web contact, plus the epoxy bed on the rail (D-81: the chine-to-rail tie has no Dominos any more, it is an epoxy bed and screws)
    expect(chine.gluedFt2).toBeLessThan(band * 1.5);
    expect(chine.netFt2).toBeCloseTo(chine.grossFt2 - chine.gluedFt2, 9);
    expect(web.gluedFt2).toBeGreaterThan(band); // all four bands
    // The deck gives up its contact with the rails and the joists.
    expect(a.detail['deck'].gluedFt2).toBeGreaterThan(0.3);
    expect(a.detail['rail-L'].gluedFt2).toBeGreaterThan(0);
    expect(a.glued.totalFt2).toBeGreaterThan(3);
    expect(a.glued.totalFt2).toBeLessThan(15);
    // Glued contacts are listed only for lamination joints; nothing exceeds its part.
    for (const d of Object.values(a.detail)) expect(d.gluedFt2).toBeLessThanOrEqual(d.grossFt2 + 1e-9);
  });

  it('split the net area into show and hidden faces by a per-part rule table', () => {
    expect(a.show.totalFt2 + a.hidden.totalFt2).toBeCloseTo(a.totalFt2, 9);
    expect(a.show.oakFt2 + a.hidden.oakFt2).toBeCloseTo(a.oakFt2, 9);
    expect(a.show.okoumeFt2 + a.hidden.okoumeFt2).toBeCloseTo(a.okoumeFt2, 9);
    expect(a.show.totalFt2).toBeGreaterThan(20);
    expect(a.hidden.totalFt2).toBeGreaterThan(20);
    // Every finished part has a named rule (nothing falls through to the all-show default).
    for (const id of Object.keys(a.detail)) expect(a.detail[id].rule, id).not.toBe('default');
    expect(a.detail['deck'].showFraction).toBe(0.5);
    expect(a.detail['storage-side-L'].showFraction).toBe(0.5);
    expect(a.detail['joist-2'].showFt2).toBe(0);
    expect(a.detail['rail-L'].showFt2).toBe(0);
    expect(a.detail['transom-backer-L1'].showFt2).toBe(0);
    expect(a.detail['side-L-gunwale'].hiddenFt2).toBe(0);
    // The web: outer face shows, inner face is hidden below the deck: between 0.5 and 1.
    expect(a.detail['side-L-web'].showFraction).toBeGreaterThan(0.5);
    expect(a.detail['side-L-web'].showFraction).toBeLessThan(1);
    expect(showRuleOf({ id: 'mystery-part' } as Part).rule).toBe('default');
  });

  it('end grain of a box follows its grain axis', () => {
    const part = { geometry: { type: 'box', size: [10, 2, 3] }, grain: 'x' } as unknown as Part;
    expect(endGrainAreaIn2(part)).toBeCloseTo(2 * 2 * 3, 9);
    expect(finishAreas([]).totalFt2).toBe(0);
  });
});

describe('finishing schedule', () => {
  it('has the five steps in order (no lid lettering by default), and six with the lettering on', () => {
    expect(sched.steps.map((s) => s.id)).toEqual(['offcut-tests', 'sand', 'stain', 'epoxy', 'varnish']);
    expect(sched.steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5]);
    expect(lettered.steps.map((s) => s.id)).toEqual(['offcut-tests', 'sand', 'stain', 'epoxy', 'engrave', 'varnish']);
    expect(lettered.steps.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6]);
    for (const s of sched.steps) {
      expect(s.instructions.length, s.id).toBeGreaterThanOrEqual(3);
      expect(s.recoat.length, s.id).toBeGreaterThan(0);
      expect(s.cure.length, s.id).toBeGreaterThan(0);
      expect(s.winter.length, s.id).toBeGreaterThan(10);
    }
  });

  it('D-99: tests the dye on offcuts first, judged under the epoxy, and dilutes it for the okoume to match the oak', () => {
    const t = sched.steps[0].instructions.join(' ');
    expect(t).toMatch(/Mix the dye: TransTint dye, Golden Brown, in water/);
    expect(t).toMatch(/Epoxy one half of each dyed panel \(one coat\), then varnish over the whole panel/);
    expect(t).toMatch(/Judge the color under the epoxy, not bare/);
    expect(t).toMatch(/dilute the dye with water for it .* until the epoxied halves match the oak/);
    expect(t).not.toMatch(/conditioner|gel stain/);
  });

  it('sands 120 then 150 and eases edges to the roundover param', () => {
    const s = sched.steps[1].instructions.join(' ');
    expect(s).toMatch(/120/);
    expect(s).toMatch(/150/);
    expect(s).toContain(`${finalFrac(p.roundoverIn)} roundover`);
  });

  it('epoxy seals the okoume and oak end grain with ONE saturation coat of the 635 epoxy and warns about oil-based stain', () => {
    const e = sched.steps[3];
    expect(e.coats).toBe(1);
    expect(e.title).toMatch(/one saturation coat/i);
    expect(e.title).toMatch(/okoume/i);
    expect(e.title).toMatch(/end grain/i);
    const text = e.instructions.join(' ');
    expect(text).toMatch(/U\.S\. Composites 635 thin epoxy: 2 parts resin to 1 part hardener by volume/);
    expect(text).not.toMatch(/105|206|207|West System|\b301\b/);
    expect(text).toMatch(/After the dye has dried: ONE saturation coat/);
    expect(text).toMatch(/Over the dye, roll and tip without scrubbing/);
    // The seal step washes the blush before sanding and varnishing.
    expect(text).toMatch(/After the seal coat cures, wash the amine blush off with water and a Scotch-Brite pad before sanding and varnishing/);
    expect(text).toMatch(/Pot life is about 35-40 min at 70 °F \(the vendor's list; check the can\)/);
    // The option, not in the quantities.
    expect(text).toMatch(/OPTION, not in the quantities: a second coat on the deck top/);
    expect(e.products).toHaveLength(1);
    // Quantity = area / coverage x (1 + waste): the okoume (show and hidden) and 2x the end grain.
    const a = sched.areas;
    const area = a.okoumeFt2 + 2 * a.oakEndGrainFt2;
    expect(EPOXY_COVERAGE).toBe(78);
    expect(e.products[0].coverageFt2PerQt).toBe(78);
    expect(e.products[0].qtNeeded).toBeCloseTo((area / 78) * 1.15, 1);
  });

  it('engraves the legend from the lid part', () => {
    const lid = partsLettered.find((x) => x.id === 'storage-lid')!;
    const s = lettered.steps[4];
    expect(lid.legend?.text).toBe('DO NOT STEP');
    expect(s.title).toContain('DO NOT STEP');
    expect(s.instructions.join(' ')).toContain(`letters (${finalFrac(lid.legend!.letterHeightIn)} tall`);
    expect(s.instructions.join(' ')).toMatch(/storage lid/);
    expect(s.instructions.join(' ')).not.toMatch(/storage-lid/);
  });

  it('varnish: 3 coats on the show faces and 2 on the hidden ones, 320 between coats, with coverage cited', () => {
    const v = sched.steps[4];
    expect(v.coats).toBe(3);
    expect(v.products).toHaveLength(2);
    const [show, hidden] = v.products;
    expect(show.coats).toBe(3);
    expect(hidden.coats).toBe(2);
    expect(show.coverageFt2PerQt).toBe(VARNISH_COVERAGE);
    expect(VARNISH_COVERAGE).toBe(140);
    expect(show.areaFt2).toBeCloseTo(sched.areas.show.totalFt2, 0);
    expect(hidden.areaFt2).toBeCloseTo(sched.areas.hidden.totalFt2, 0);
    expect(show.qtNeeded).toBeCloseTo(((sched.areas.show.totalFt2 * 3) / 140) * 1.15, 1);
    expect(hidden.qtNeeded).toBeCloseTo(((sched.areas.hidden.totalFt2 * 2) / 140) * 1.15, 1);
    expect(v.instructions.join(' ')).toMatch(/320/);
    expect(v.instructions.join(' ')).toMatch(/UV/);
    expect(v.instructions.join(' ')).toMatch(/QUARTS, not a gallon/);
  });

  it('gives winter temperature notes with an epoxy time factor', () => {
    expect(epoxyTimeFactor(70)).toBeCloseTo(1, 9);
    expect(epoxyTimeFactor(52)).toBeCloseTo(2, 9);
    expect(sched.steps[3].winter).toMatch(/60 °F/);
    expect(sched.steps[4].winter).toMatch(/60 °F/);
  });

  it('every product with a coverage cites it in ft2 per quart, and every quantity is positive', () => {
    for (const s of sched.steps) for (const pr of s.products) {
      expect(pr.qtNeeded, pr.name).toBeGreaterThan(0);
      if (s.id !== 'engrave') expect(pr.coverageFt2PerQt, pr.name).toBeGreaterThan(0);
    }
  });
});

describe('buy list', () => {
  it('rounds to gallons, quarts and pints', () => {
    expect(containers(0.2)).toEqual([{ unit: 'pt', qty: 1, qt: 0.5 }]);
    expect(containers(1.2)).toEqual([{ unit: 'qt', qty: 1, qt: 1 }, { unit: 'pt', qty: 1, qt: 0.5 }]);
    expect(containers(3.59)).toEqual([{ unit: 'gal', qty: 1, qt: 4 }]);
    expect(containers(4.5)).toEqual([{ unit: 'gal', qty: 1, qt: 4 }, { unit: 'pt', qty: 1, qt: 0.5 }]);
    expect(containers(7.5)).toEqual([{ unit: 'gal', qty: 2, qt: 8 }]);
  });

  it('covers the quantity the schedule computes', () => {
    const total = (re: RegExp): number => sched.buy.filter((b) => re.test(b.item)).reduce((s, b) => s + b.qt, 0);
    const need = (id: string, i = 0): number => sched.steps.find((s) => s.id === id)!.products[i].qtNeeded;
    expect(total(/spar varnish/i)).toBeGreaterThanOrEqual(need('varnish', 0) + need('varnish', 1));
    // D-99: the dye concentrate by the bottle: one 2 oz bottle makes 2 quarts at the starting strength, more than the show faces need.
    const dye = sched.buy.filter((b) => DYE_BUY_RE.test(b.item));
    expect(dye).toHaveLength(1);
    expect(dye[0]).toMatchObject({ unit: 'bottle', qty: 1 });
    expect(dye[0].qty * DYE.bottleFlOz / DYE.flOzPerQt).toBeGreaterThanOrEqual(need('stain', 0));
    expect(sched.buy.some((b) => /conditioner|gel stain|wood stain/i.test(b.item))).toBe(false);
    // the epoxy: 2/3 of the mixed epoxy is resin (seal coat + glue joints), bought as the kit the BOM prices.
    const e = sched.epoxy;
    expect(total(EPOXY_BUY_RE)).toBeGreaterThanOrEqual(e.resinFlOz / 32 - 1e-9);
    for (const b of sched.buy) {
      expect(DYE_BUY_RE.test(b.item) ? ['bottle'] : ['gal', 'qt', 'pt']).toContain(b.unit);
      expect(Number.isInteger(b.qty * 2)).toBe(true); // whole containers, or a product sold in two sizes as one row ("1 qt + 1 pt" = 1.5 qt)
    }
    // one product is one row: no two rows share an item and a note
    expect(new Set(sched.buy.map((b) => `${b.item}|${b.note}`)).size).toBe(sched.buy.length);
  });

  it('buys varnish in whole quarts, never a gallon', () => {
    const v = sched.buy.filter((b) => /varnish/i.test(b.item) && !/thinner/i.test(b.item));
    expect(v).toHaveLength(1);
    expect(v[0].unit).toBe('qt');
    expect(v[0].qty).toBeGreaterThanOrEqual(1);
    const need = sched.steps[4].products.reduce((a, q) => a + q.qtNeeded, 0);
    expect(v[0].qty).toBe(Math.ceil(need - 1e-9));
    // Right-sized: well under the old 4-qt (gallon) buy.
    expect(v[0].qty).toBeLessThan(4);
  });

  it('D-99: dyes the SHOW faces only, one coat, with the one dye', () => {
    const st = sched.steps.find((s) => s.id === 'stain')!;
    expect(st.coats).toBe(1);
    expect(st.products).toHaveLength(1);
    expect(st.products[0].name).toMatch(/^TransTint dye, Golden Brown, mixed with water/);
    expect(st.products[0].areaFt2).toBeCloseTo(sched.areas.show.totalFt2, 0);
    expect(st.products[0].coats).toBe(1);
    const t = st.instructions.join(' ');
    expect(t).toMatch(/No dye on hidden faces .* or on plywood edges/);
    expect(t).toMatch(/Keep dye off every glue face: it weakens the bond/);
    expect(t).toMatch(/Wipe the face with a damp rag and let it dry .* Sand lightly at 220/);
    expect(t).toMatch(/In a cold shop, 24 h before the epoxy/);
  });
});

describe('one epoxy, the kit the BOM buys: U.S. Composites 635 at 2:1 (right-sized finish)', () => {
  const buy = (re: RegExp) => sched.buy.filter((b) => re.test(b.item));
  const text = sched.steps.map((s) => s.instructions.join(' ')).join(' ') + sched.assumptions.join(' ');

  it('has no West System 207, 209 or pump lines in the buy list; the pumps of the kit are the BOM\'s; every ratio is 2:1', () => {
    expect(EPOXY_RESIN_PARTS).toBe(2);
    expect(EPOXY_SYSTEM.ratio).toBe('2:1');
    expect(buy(/207|209|hardener|West System/i)).toHaveLength(0);
    expect(buy(EPOXY_BUY_RE).length).toBeGreaterThan(0);
    expect(sched.supplies).toHaveLength(0);
    expect(JSON.stringify(sched.buy)).not.toMatch(/\b303\b|\b301\b|5:1/);
    expect(text).toMatch(/2 parts resin to 1 part hardener by volume/);
    expect(text).not.toMatch(/5:1|\b105\b|\b206\b|\b207\b/);
  });

  it('keeps the second deck-top coat as an option, outside the quantities (no 207 option: that hardener is not bought)', () => {
    expect(text).toMatch(/second coat on the deck top/);
    expect(text).not.toMatch(/207 special clear hardener/);
  });

  it('totals the mixed epoxy as the seal coat (+15 %) plus the glue joints (+20 %), resin 2/3 and hardener 1/3', () => {
    const e = sched.epoxy;
    const coat = sched.steps.find((s) => s.id === 'epoxy')!.products[0].qtNeeded * 32;
    expect(e.coatingFlOz).toBeCloseTo(coat, 6);
    expect(e.glueFlOz).toBeCloseTo(glueEpoxyFlOz(parts, undefined, p) * 1.2, 6);
    expect(e.totalMixedFlOz).toBeCloseTo(e.coatingFlOz + e.glueFlOz, 6);
    expect(e.resinFlOz).toBeCloseTo((e.totalMixedFlOz * 2) / 3, 6);
    expect(e.hardenerFlOz).toBeCloseTo(e.totalMixedFlOz / 3, 6);
    // The closes are glue joints (the same epoxy): no separate close epoxy, and the note about the small batches is in the schedule.
    expect(sched.closeEpoxyFlOz).toBe(0);
    expect(e.closeGlueFlOz).toBeGreaterThan(5);
    expect(e.closeGlueFlOz).toBeLessThan(glueEpoxyFlOz(parts));
  });
});

describe('build review round 1: glue epoxy by joint type (MUST-10)', () => {
  const est = glueJointEstimates(parts);
  const sum = (kind: string): number => est.filter((g) => g.kind === kind).reduce((a, g) => a + g.flOz, 0);
  const n = (kind: string): number => est.filter((g) => g.kind === kind).reduce((a, g) => a + g.count, 0);

  it('is a realistic total, far above the old 0.12 fl oz a joint', () => {
    const total = glueEpoxyFlOz(parts);
    const joints = est.reduce((a, g) => a + g.count, 0);
    expect(joints).toBeGreaterThan(100);
    expect(total).toBeGreaterThan(joints * 0.12 * 2);
    expect(total).toBeGreaterThan(30);
    expect(total).toBeLessThan(90);
    expect(total).toBeCloseTo(est.reduce((a, g) => a + g.flOz, 0), 9);
  });

  it('prices a face-glue line at the middle of West\'s 0.5-0.75 fl oz/ft2, not the old 1.0', () => {
    expect(GLUE_FLOZ_PER_FT2).toBeGreaterThanOrEqual(0.5);
    expect(GLUE_FLOZ_PER_FT2).toBeLessThanOrEqual(0.75);
  });

  it('puts a Domino at 0.1-0.2 fl oz and counts a joint listed on both parts once', () => {
    for (const k of ['4×20', '5×30']) {
      expect(DOMINO_FLOZ[k]).toBeGreaterThanOrEqual(0.1);
      expect(DOMINO_FLOZ[k]).toBeLessThanOrEqual(0.2);
    }
    // D-81: the chine-to-rail tie has NO Dominos (an epoxy bed and screws; the analysis never credited them): 16 of 5×30 in the frame, 2 of 6×40 at the rail ends, and so on.
    expect(n('domino')).toBeGreaterThan(10);
    expect(n('domino')).toBeLessThan(60);
    const chine = est.filter((g) => g.kind === 'domino' && [g.a, g.b].sort().join('|') === 'rail-L|side-L-chine');
    expect(chine).toHaveLength(0);
    expect(est.some((g) => g.kind === 'domino')).toBe(true);
    expect(sum('domino') / n('domino')).toBeGreaterThanOrEqual(0.1);
    expect(sum('domino') / n('domino')).toBeLessThanOrEqual(0.25);
  });

  it('prices a full-face lamination by area (0.5-1 fl oz per ft2) and a fillet joint higher than a Domino', () => {
    const band = est.find((g) => g.kind === 'lamination' && /side-L-chine/.test(g.a + g.b) && /side-L-web/.test(g.a + g.b))!;
    const bandFt2 = (1.5 * 58.75) / 144;
    expect(band.flOz).toBeGreaterThan(0.5 * bandFt2 - 1e-9);
    expect(band.flOz).toBeLessThanOrEqual(1 * bandFt2 + 0.01);
    expect(sum('fillet') / n('fillet')).toBeGreaterThan(DOMINO_FLOZ['5×30']);
  });

  it('can be limited to the joints that touch some parts (the end closes)', () => {
    const closes = glueEpoxyFlOz(parts, (x) => x.step === 4.4);
    expect(closes).toBeGreaterThan(5);
    expect(closes).toBeLessThan(glueEpoxyFlOz(parts));
    expect(glueEpoxyFlOz([])).toBe(0);
  });
});

describe('build review round 1: stain, then seal (MUST-2)', () => {
  it('dyes the show faces, then epoxy-seals them, with water-based dye as the safe route (D-99)', () => {
    const ids = sched.steps.map((s) => s.id);
    expect(ids.indexOf('stain')).toBeLessThan(ids.indexOf('epoxy'));
    const stain = sched.steps.find((s) => s.id === 'stain')!;
    const epoxy = sched.steps.find((s) => s.id === 'epoxy')!;
    expect(stain.title).toMatch(/show faces/);
    expect(stain.instructions.join(' ')).toMatch(/Water-based dye under epoxy is the safe route/);
    expect(stain.instructions.join(' ')).toMatch(/Dye every SHOW face before its first coat of epoxy, one coat/);
    expect(epoxy.title).toMatch(/one saturation coat/);
    expect(epoxy.instructions.join(' ')).toMatch(/dados, edges and hidden faces were already coated/);
    expect(epoxy.instructions.join(' ')).not.toMatch(/Seal ALL faces/);
    expect(sched.steps[0].instructions.join(' ')).toMatch(/BEFORE any show face is dyed, sealed or coated/);
  });
  it('runs in two sessions and leaves the hardware off', () => {
    expect(sched.steps[1].instructions.join(' ')).toMatch(/underside while the hull is still inverted/);
    expect(sched.steps[4].instructions.join(' ')).toMatch(/Hardware, hinges and the running gear stay off/);
  });
});

describe('finishing steps are written as short items (Eric 2026-10-12)', () => {
  it('every step has 3-8 items with sub-bullets, flat instructions to match, no buying and no long decimals', () => {
    for (const s of sched.steps) {
      expect(s.items.length, s.id).toBeGreaterThanOrEqual(3);
      expect(s.items.length, s.id).toBeLessThanOrEqual(8);
      expect(s.items.some((q) => q.sub?.length), s.id).toBe(true);
      expect(s.instructions.length, s.id).toBe(s.items.reduce((n, q) => n + 1 + (q.sub?.length ?? 0), 0));
      const t = s.instructions.join(' ');
      expect(t, s.id).not.toMatch(/\bbuy\b|\$/i);
      expect(t, s.id).not.toMatch(/\d\.\d{3,}/);
      expect(t, s.id).not.toMatch(/\b[a-z]+(?:[A-Z][a-z0-9]*)+(In|Lb|Psi|Deg)\b/);
    }
  });
});

describe('readability round 2 (finishing text)', () => {
  for (const [name, spec] of [['Standard', 0], ['Extreme', 1]] as const) {
    it(`${name}: no decision id, decimal or code name in the finishing steps, assumptions or glue rule`, () => {
      const pp = { ...defaultParams(), weatherSpec: spec };
      const sch = finishingSchedule(buildModel(pp), pp);
      const text = [...sch.steps.flatMap((s) => [s.title, ...s.instructions, s.recoat, s.cure, s.winter]), sch.glue.adhesiveRule, ...sch.assumptions.filter((a) => !/ft²|fl oz/.test(a))].join('\n');
      expect(text).not.toMatch(/\b[DAQ]-\d+\b/);
      expect(text).not.toMatch(/\d\.\d/);
      expect(text).not.toMatch(/glueEpoxyFlOz|SHOW_RULES/);
    });
  }
});

