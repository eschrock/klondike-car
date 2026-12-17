/**
 * The weather spec (D-73, Eric 2026-10-12): Standard (the default: garage-kept, used a few times a year, wet at most at a rainy derby) against Extreme weather (stored outside, near salt,
 * exposed regularly). Both are built from the same design; these tests pin what differs in the BOM, the finishing schedule, the assembly text and the build book, and the price difference.
 */
import { describe, expect, it } from 'vitest';
import { buildModel } from '../model';
import { totalMass } from '../model/mass';
import { THIN_SHEET, WEATHER_SPEC, defaultParams, thinSheet, type Params } from '../params';
import { bom, type Bom, type BomLine } from './bom';
import { assemblySteps, flattenInstr, glueCard, standardText } from './assembly';
import { buildBookHtml } from './build-book';
import { URETHANE_COVERAGE, VARNISH_COVERAGE, finishAreas, finishMaterial, finishingSchedule, glueEpoxyFlOz, glueJointEstimates, glueTitebond, standardAdhesive, urethaneContainers } from './finishing';
import { BuildData } from './package';
import { OWNED_NOTE, PLYWOOD_PRICE, TITEBOND_BOTTLES, metalPrice, specOf, std304 } from './prices';
import { lbDelta, weatherChipText, weatherLine } from '../ui/build-helpers';

const std: Params = { ...defaultParams(), weatherSpec: WEATHER_SPEC.standard };
const ext: Params = { ...defaultParams(), weatherSpec: WEATHER_SPEC.extreme };
const stdParts = buildModel(std);
const extParts = buildModel(ext);
const bStd = bom(stdParts, std);
const bExt = bom(extParts, ext);
const lines = (b: Bom): BomLine[] => b.sections.flatMap((s) => s.lines);
/** D-80's follow-the-weather thin sheet (6 mm Baltic birch under Standard, 6 mm okoume under Extreme) on the 12 mm deck. The defaults are now the 5 mm white oak plywood and the 13 mm deck as bought (2026-10-24), the same sheet in both specs. */
const fwStd: Params = { ...std, thinSheetMaterial: THIN_SHEET.followWeather, deckPlyIn: 0.472, seatBackPlyIn: 0.472, seatBackThickIn: 0.472 };
const fwExt: Params = { ...fwStd, weatherSpec: WEATHER_SPEC.extreme };
const fwStdParts = buildModel(fwStd);
const fwExtParts = buildModel(fwExt);
const bFwStd = bom(fwStdParts, fwStd);
const bFwExt = bom(fwExtParts, fwExt);
const allText = (b: BomLine): string => `${b.key} ${b.description}`;

describe('the two specs', () => {
  it('Standard is the default', () => {
    expect(defaultParams().weatherSpec).toBe(WEATHER_SPEC.standard);
    expect(specOf(defaultParams())).toBe('standard');
    expect(specOf(ext)).toBe('extreme');
    expect(bom(buildModel(defaultParams()), defaultParams()).spec).toBe('standard');
    expect(bStd.spec).toBe('standard');
    expect(bExt.spec).toBe('extreme');
  });

  it('Standard has no 316 line; neither spec has a Sipo line (D-79: beech Dominos from the shop, epoxied in under Extreme); Standard has no scupper or box-drain line (D-83); neither has a conditioner or gel stain, and both buy the one dye bottle (D-99)', () => {
    for (const l of lines(bStd)) {
      expect(allText(l), l.key).not.toMatch(/316/);
      expect(allText(l), l.key).not.toMatch(/sipo/i);
      expect(l.vendor ?? '', l.key).not.toMatch(/316/);
      expect(l.key, l.key).not.toMatch(/^(stain|conditioner|gel-stain)|^(scupper|storage-drain)/);
      expect(allText(l), l.key).not.toMatch(/stain or dye|pre-stain conditioner|gel stain|nipple|scupper/i);
    }
    for (const b of [bStd, bExt]) {
      const dye = lines(b).filter((l) => /^dye-/.test(l.key));
      expect(dye.map((l) => [l.key, l.qty, l.extUsd, l.basis])).toEqual([['dye-bottle', 1, 20, 'estimate']]);
      expect(dye[0].description).toMatch(/^TransTint liquid dye, Golden Brown, 2 oz bottle/);
      expect(lines(b).some((l) => /^(conditioner|gel-stain|stain)-/.test(l.key))).toBe(false);
    }
    // no stain: no dye line, and the Standard BOM is $20 less
    const clear: Params = { ...std, stainShowFaces: 0 };
    const bClear = bom(stdParts, clear);
    expect(lines(bClear).some((l) => /^dye-/.test(l.key))).toBe(false);
    expect(bStd.totalUsd - bClear.totalUsd).toBeCloseTo(20, 2);
    for (const l of lines(bExt)) expect(allText(l), l.key).not.toMatch(/sipo/i);
    // and the other way round: the specs do differ
    expect(lines(bExt).some((l) => /316/.test(l.key))).toBe(true);
    expect(lines(bExt).some((l) => /^Domino/.test(l.key) && /beech.*epoxied in/.test(l.description))).toBe(true);
    expect(lines(bStd).some((l) => /^Domino/.test(l.key) && /beech/.test(l.description))).toBe(true);
    expect(lines(bStd).some((l) => /^18-8 /.test(l.key))).toBe(true);
    // Extreme keeps the nipples (316, real price)
    expect(lines(bExt).some((l) => l.key === 'scupper')).toBe(true);
  });

  it('Standard uses Titebond III (shop stock, $0, kept on the list) and less epoxy than Extreme; Extreme uses epoxy everywhere', () => {
    const tb = lines(bStd).filter((l) => /^titebond/.test(l.key));
    expect(tb.length).toBe(1);
    expect(tb[0].description).toMatch(/Titebond III/);
    expect(tb[0].key).toBe('titebond');
    expect([tb[0].basis, tb[0].unitUsd, tb[0].extUsd]).toEqual(['owned', 0, 0]);
    expect(tb[0].notes).toContain(OWNED_NOTE);
    expect(tb[0].qty).toBe(Math.ceil(finishingSchedule(stdParts, std).glue.titebondFlOz)); // fl oz of glue the joints need
    expect(lines(bExt).some((l) => /titebond/i.test(allText(l)))).toBe(false);
    expect(bStd.consumables.epoxyFlOz).toBeLessThan(bExt.consumables.epoxyFlOz);
    expect(bStd.consumables.finishEpoxyFlOz).toBeLessThan(bExt.consumables.finishEpoxyFlOz);
    expect(bStd.consumables.glueEpoxyFlOz).toBeLessThan(bExt.consumables.glueEpoxyFlOz);
    expect(bStd.consumables.sealedFt2).toBe(0);
    expect(bExt.consumables.sealedFt2).toBeGreaterThan(25); // D-120: 27.2 ft2 (31.0 with the okoume seat back, which the solid oak panel no longer adds to the saturated plywood)
    // the Titebond joints are the wood-to-wood glue-ups (D-92: one glue per glue-up): the hangers and backers, the edge-glued panels; the epoxy ones the laminations, fillets, deck, bedding and every joint glued with them
    const sStd = finishingSchedule(stdParts, std);
    expect(sStd.glue.titebondJoints).toBeGreaterThan(15);
    expect(sStd.glue.titebondFlOz).toBeGreaterThan(0);
    expect(sStd.glue.titebondFlOz).toBeLessThanOrEqual(TITEBOND_BOTTLES[1].flOz);
    expect(finishingSchedule(extParts, ext).glue.titebondJoints).toBe(0);
  });

  it('the wood-screw sizes number 3 or fewer in both specs, whatever the thin sheet (nothing in the BOM adds a fourth)', () => {
    for (const w of [WEATHER_SPEC.standard, WEATHER_SPEC.extreme]) for (const m of [THIN_SHEET.followWeather, THIN_SHEET.whiteOakPly, THIN_SHEET.okoumeMarine, THIN_SHEET.balticBirch3mm, THIN_SHEET.balticBirch6mm]) {
      const p: Params = { ...defaultParams(), weatherSpec: w, thinSheetMaterial: m };
      const b = bom(buildModel(p), p, { noCompare: true });
      const sizes = new Set(lines(b).filter((l) => /wood screw/.test(l.key) && !/^(Heat|Thumb)/.test(l.key)).map((l) => l.key.replace(/^(316|18-8) /, '').replace(/^(pan|trim)-head /, ''))); // D-91: the rail-to-chine trim-head #8 x 2-1/2 is a head style of the third size; D-77: the strap's pan-head #8 x 1-1/4 is a head style of the second size, not a fourth size
      expect([...sizes].sort(), `weather ${w}, sheet ${m}`).toEqual(['wood screw #8 x 1-1/4"', 'wood screw #8 x 2-1/2"', 'wood screw #8 x 5/8"']); // D-82: every wood screw is a #8
    }
  });

  it('the hardware-into-thin-stock screws are #8 x 5/8 (the third D-72 size), not a fourth', () => {
    const bat = lines(bExt).filter((l) => /wood screw #8 x 5\/8"/.test(l.key));
    expect(bat.length).toBe(1);
    expect(bat[0].qty).toBeGreaterThanOrEqual(12); // the two lid hinges, 3 into the lid frame and 3 into the fixed strip each (D-89)
    expect(lines(bStd).some((l) => /wood screw #6 x (3\/8|1\/2|5\/8)"/.test(l.key))).toBe(false);
  });
});

describe('the price difference', () => {
  const c = bStd.weatherCompare;
  const cFw = bFwStd.weatherCompare;

  it('Extreme costs more, section by section the difference adds up, and both BOMs read the same comparison', () => {
    const cases = [[cFw, bFwStd, bFwExt], [c, bStd, bExt]] as const; // the follow-the-weather sheet, then the defaults (2026-10-24: the same 5 mm white oak plywood in both specs)
    for (const [c, bStd, bExt] of cases) {
    expect(c.computed).toBe(true);
    expect(c.activeSpec).toBe('standard');
    expect(c.deltaUsd).toBeGreaterThan(0);
    expect(c.standardUsd).toBeCloseTo(bStd.totalUsd, 2);
    expect(c.extremeUsd).toBeCloseTo(bExt.totalUsd, 2);
    expect(c.deltaUsd).toBeCloseTo(bExt.totalUsd - bStd.totalUsd, 2);
    expect(Object.values(c.deltaBySection).reduce((a, v) => a + v, 0)).toBeCloseTo(c.deltaUsd, 1);
    expect(c.deltaCoreUsd + c.deltaTouchesUsd).toBeCloseTo(c.deltaUsd, 1);
    for (const s of bStd.sections) expect(c.deltaBySection[s.id], s.id).toBeCloseTo(bExt.sections.find((q) => q.id === s.id)!.subtotalUsd - s.subtotalUsd, 2);
    expect(c.deltaBySection.fasteners).toBeGreaterThan(0);
    expect(c.deltaBySection.consumables).toBeGreaterThan(0);
    const e = bExt.weatherCompare;
    expect(e.activeSpec).toBe('extreme');
    expect([e.standardUsd, e.extremeUsd, e.deltaUsd]).toEqual([c.standardUsd, c.extremeUsd, c.deltaUsd]);
    expect(e.deltaLb).toBeCloseTo(c.deltaLb, 6);
    }
  });

  it('carries the mass of the thin sheet: the 6 mm Baltic birch (Standard) is heavier than the 6 mm okoume (Extreme)', () => {
    expect(cFw.thinSheetStandard).toBe('6 mm Baltic birch');
    expect(cFw.thinSheetExtreme).toBe('6 mm okoume');
    expect(cFw.standardLb).toBeCloseTo(totalMass(fwStdParts), 6);
    expect(cFw.extremeLb).toBeCloseTo(totalMass(fwExtParts), 6);
    expect(cFw.deltaLb).toBeLessThan(-1); // Extreme is lighter
    expect(cFw.deltaLb).toBeGreaterThan(-8);
    expect([c.thinSheetStandard, c.thinSheetExtreme]).toEqual(['5 mm white oak plywood', '5 mm white oak plywood']); // the defaults (2026-10-24: as bought)
  });

  it('a thin sheet chosen by hand does not change with the weather: the same thin parts; the mass difference is only the rest of the spec', () => {
    const p: Params = { ...defaultParams(), thinSheetMaterial: THIN_SHEET.okoumeMarine };
    const cc = bom(buildModel(p), p).weatherCompare;
    // (2026-10-24: D-96/97/98) the comparison always rebuilds the other spec's parts, so its mass difference is the rest of the spec (the 316 hardware, the glue; about 0.3 lb), not 0; the thin sheet parts are the same
    const thin = (q: Params) => buildModel(q).filter((x) => x.kind === 'sheet' && x.stock && x.stock.t < 0.3).map((x) => `${x.id} ${x.stock!.t} ${x.massLb.toFixed(6)}`);
    expect(thin({ ...p, weatherSpec: WEATHER_SPEC.extreme })).toEqual(thin({ ...p, weatherSpec: WEATHER_SPEC.standard }));
    expect(cc.deltaLb).toBeCloseTo(cc.extremeLb - cc.standardLb, 9);
    expect(Math.abs(cc.deltaLb)).toBeLessThan(0.5);
    expect(cc.thinSheetStandard).toBe(cc.thinSheetExtreme);
    expect(cc.deltaUsd).toBeGreaterThan(0);
  });

  it('is lazy and not enumerable, and the inner call does not recurse', () => {
    const b = bom(stdParts, std);
    expect(Object.keys(b)).not.toContain('weatherCompare');
    expect(JSON.stringify(b)).not.toContain('weatherCompare');
    const inner = bom(stdParts, std, { noCompare: true }).weatherCompare;
    expect(inner.computed).toBe(false);
    expect(inner.deltaUsd).toBe(0);
  });

  it('has the words the Build tab and the book print', () => {
    expect(weatherChipText(cFw)).toMatch(/^Extreme weather adds \$[\d,]+\.\d\d \(−\d+\.\d lb\)$/); // the follow-the-weather sheet: Extreme is lighter
    expect(weatherChipText(bFwExt.weatherCompare)).toMatch(/^Standard saves \$[\d,]+\.\d\d \(\+\d+\.\d lb\)$/);
    expect(weatherChipText(c)).toMatch(/^Extreme weather adds \$[\d,]+\.\d\d \([+−]\d+\.\d lb\)$/); // the defaults (2026-10-24: the same 5 mm white oak plywood in both specs)
    expect(lbDelta(2.84)).toBe('+2.8 lb');
    expect(lbDelta(-2.84)).toBe('−2.8 lb');
    expect(weatherLine(c)).toMatch(/^Weather spec: Standard\. Standard \$.*; Extreme weather \$.*; Extreme adds \$.* and /);
  });
});

describe('Bolt Depot by the piece', () => {
  it('prices a fastener per piece when that is cheaper than the bag, and by the bag when the bag is cheaper', () => {
    const fast = lines(bStd).filter((l) => /^18-8 /.test(l.key));
    const screw = fast.find((l) => l.key === '18-8 wood screw #8 x 1-1/4"')!;
    expect([screw.unitUsd, screw.packQty]).toEqual([0.29, undefined]);
    expect(screw.extUsd).toBeCloseTo(screw.qty * 0.29, 2);
    expect(screw.section).toBe('Fasteners');
    // 3/8 in fender washers (the knee bolts no longer buy any: they take a narrow flat washer under each head): 20 x 0.41 = 8.20 against the bag of 50 at 14.51
    const w38 = lines(bStd).find((l) => l.key === '18-8 fender washer 3/8"')!;
    expect([w38.qty, w38.unitUsd, w38.packQty]).toEqual([20, 0.41, undefined]);
    // the 20 1/4-20 nylocks (24 before the hanger bolts were counted once) are 3.20 by the piece against 10.36 for the bag
    const nut = fast.find((l) => l.key === '18-8 nylon-insert lock nut 1/4-20')!;
    expect([nut.qty, nut.unitUsd]).toEqual([18, 0.16]);
  });

  it('prices the Standard fasteners below the Extreme ones', () => {
    const sub = (b: typeof bStd) => b.sections.find((s) => s.id === 'fasteners')!.subtotalUsd;
    expect(sub(bStd)).toBeLessThan(sub(bExt));
    // Eric 2026-10-24: the seat-back hinge inserts are the Bolt Depot 0.512 in flush insert (an oak pad behind the panel gives the room), quoted, one line: the 6 hinge inserts (D-113: the 8 sign inserts are gone)
    expect(lines(bStd).some((l) => l.key === 'zinc threaded insert #10-32 x 5/16"')).toBe(false);
    const signIns = lines(bStd).find((l) => l.key === 'zinc threaded insert #10-32 x 33/64"')!;
    expect([signIns.basis, signIns.qty, signIns.unitUsd]).toEqual(['quoted', 6, 0.2]);
    expect(signIns.decision).toBeFalsy();
    expect(signIns.url).toMatch(/product=23869$/);
    // the #8 x 2-1/2 that replaced the #6 is a real quoted screw (D-82)
    const eight = lines(bStd).find((l) => l.key === '18-8 wood screw #8 x 2-1/2"')!;
    expect([eight.basis, eight.unitUsd, eight.qty]).toEqual(['quoted', 0.6, 8]); // D-91: the 16 rail-to-chine screws are trim-head now, a line of their own; the rib knees keep 8
  });
});

describe('Standard hardware', () => {
  const byKey = (k: string): BomLine => lines(bStd).find((l) => l.key === k)!;
  it('prices the 304 hinges (no lid stay, D-89), the zinc collars and D-rings, the galvanized eye bolts and chain from the Standard research', () => {
    expect(byKey('seat-hinge').extUsd).toBeCloseTo(12.99, 2); // D-83: Ace 2" stainless pair (check the package for 304)
    expect(byKey('seat-hinge').notes).toMatch(/check the package for 304/);
    expect(lines(bStd).some((l) => /^storage-(latch|catch)/.test(l.key))).toBe(false); // D-89: oak turn-buttons from offcuts, no latches
    expect(lines(bStd).some((l) => l.key === 'storage-lid-stay')).toBe(false); // D-89: the lid rests on the upright seat back
    expect(byKey('storage-hinge').extUsd).toBeCloseTo(5.47, 2); // D-83: Everbilt 2-1/2" stainless pair
    expect(byKey('storage-hinge').notes).toMatch(/check the package for 304/);
    const gaskets = lines(bStd).filter((l) => /^storage-gasket/.test(l.key));
    expect(gaskets.reduce((a, l) => a + l.extUsd, 0)).toBeCloseTo(8.69, 2); // D-83: ONE Frost King 17 ft roll covers all four gasket lines
    const ring = byKey('lash-point'); // D-83: Harbor Freight 1/4" cargo D-rings by the 2-pack, 8 rings = 4 packs
    expect([ring.unitUsd, ring.qty, ring.packQty, ring.needed, ring.extUsd]).toEqual([2.99, 4, 2, 8, 11.96]);
    expect(ring.basis).toBe('quoted');
    expect(byKey('steer-eye').unitUsd).toBe(11.94);
    expect(byKey('steer-anchor').unitUsd).toBe(11.1);
    expect(byKey('steer-chain').unitUsd).toBeCloseTo((10.89 / 12) * 2.12 + 2 * 1.99, 2);
    const collar = lines(bStd).find((l) => /shaft collar/.test(l.key))!;
    expect(collar.key).toMatch(/^zinc-plated/);
    expect(collar.unitUsd).toBe(4.52);
    const insert = lines(bStd).find((l) => /threaded insert/.test(l.key))!;
    expect(insert.key).toMatch(/^zinc /);
    // the model's part names say 316: the Standard BOM says 304
    for (const l of lines(bStd).filter((q) => /snap|pivot/.test(q.key))) expect(l.description).not.toMatch(/316/);
    expect(std304('Brake cord snap hook L (316 stainless)')).toBe('Brake cord snap hook L (304 stainless)');
    // Extreme: 316 eye bolts and chain, 316 collars
    expect(lines(bExt).find((l) => l.key === 'steer-eye')!.unitUsd).toBe(50.77);
    expect(lines(bExt).find((l) => /shaft collar/.test(l.key))!.key).toMatch(/^316/);
  });

  it('lists the beech Dominos from the shop at $0 in both specs, each with a quantity (D-79)', () => {
    for (const b of [bStd, bExt]) {
      const d = lines(b).filter((l) => /^Domino/.test(l.key));
      expect(d.length).toBeGreaterThanOrEqual(2);
      for (const l of d) { expect([l.basis, l.unitUsd, l.extUsd], l.key).toEqual(['owned', 0, 0]); expect(l.qty, l.key).toBeGreaterThan(0); expect(l.packUsd, l.key).toBeUndefined(); }
    }
  });

  it('puts the shop stock on the list at $0, never as an estimate, in both specs (D-79)', () => {
    for (const b of [bStd, bExt]) {
      const owned = lines(b).filter((l) => l.basis === 'owned');
      const keys = owned.map((l) => l.key);
      for (const re of [/^Domino/, /^sandpaper$/, /^supplies$/, /^thinner-/, /^contact-cement$/, /^brake-chock-cord$/, /^brake-stop-cord$/]) expect(keys.some((k) => re.test(k)), `${b.spec} ${re}`).toBe(true);
      for (const l of owned) { expect(l.extUsd, l.key).toBe(0); expect(l.notes, l.key).toContain(OWNED_NOTE); }
      expect(b.estimateUsd).toBeCloseTo(lines(b).filter((l) => l.basis === 'estimate').reduce((a, l) => a + l.extUsd, 0), 2); // owned lines add nothing to the estimate share
    }
    expect(lines(bStd).some((l) => l.key === 'titebond' && l.basis === 'owned')).toBe(true);
  });
});

describe('plywood, from thinSheet(p)', () => {
  it('names the sheet, its glue, its size and its price from the thin sheet in effect', () => {
    for (const [w, m] of [[0, 0], [1, 0], [0, THIN_SHEET.balticBirch3mm], [1, THIN_SHEET.whiteOakPly]] as const) {
      const p: Params = { ...defaultParams(), weatherSpec: w, thinSheetMaterial: m };
      const t = thinSheet(p);
      const b = bom(buildModel(p), p, { noCompare: true });
      const l = b.sections.find((s) => s.id === 'plywood')!.lines.find((q) => q.key === t.priceKey && /thin sheet/.test(q.description))!;
      expect(l, `${w}/${m}`).toBeTruthy();
      expect(l.description).toContain(t.name.replace(/(\d+\/\d+) in\b/, '$1"')); // the shop writes the inch mark
      expect(l.description).toContain(t.glue);
      expect(l.description).toContain(`${t.sheetWidthIn / 12} x ${t.sheetLengthIn / 12} ft`);
      expect(l.unitUsd).toBe(PLYWOOD_PRICE[t.priceKey].usd);
      expect(l.description).not.toMatch(/Marine okoume/); // the deck line is the marine okoume
    }
    const deck = bStd.sections.find((s) => s.id === 'plywood')!.lines.find((q) => q.key === '13 mm')!; // (2026-10-24: the 13 mm deck as bought)
    expect(deck.description).toMatch(/Marine okoume plywood \(BS 1088\)/);
  });
});

describe('the thin-sheet line is priced by priceKey (D-80)', () => {
  const expected: Record<string, number> = { 'baltic-6mm': 49, 'okoume-6mm': 158.65, 'white-oak-1/4': 113, 'baltic-3mm': 40 };
  it('prices each THIN_SHEET option by its own key, in both specs: Peach State Baltic birch $49, Aircraft Spruce okoume $158.65, The Wood Yard white oak ply $113 and 3 mm Baltic $40', () => {
    for (const w of [WEATHER_SPEC.standard, WEATHER_SPEC.extreme]) for (const m of Object.values(THIN_SHEET)) {
      const p: Params = { ...defaultParams(), weatherSpec: w, thinSheetMaterial: m, deckPlyIn: 0.472, seatBackPlyIn: 0.472, seatBackThickIn: 0.472 }; // the 12 mm deck sheet of D-80 (2026-10-24: the default deck is the 13 mm sheet as bought)
      const t = thinSheet(p);
      const b = bom(buildModel(p), p, { noCompare: true });
      const ply = b.sections.find((x) => x.id === 'plywood')!.lines;
      const thin = ply.find((l) => /thin sheet/.test(l.description))!;
      expect(thin.key, `${w}/${m}`).toBe(t.priceKey);
      expect(thin.unitUsd, `${w}/${m}`).toBe(expected[t.priceKey]);
      expect(thin.basis, `${w}/${m}`).toBe('quoted');
      expect(thin.url, `${w}/${m}`).toMatch(/^https:\/\//);
      expect(ply.find((l) => l.key === '12 mm')!.unitUsd).toBe(90); // the deck sheet stays The Wood Yard's
      expect(ply.find((l) => l.key === '12 mm')!.notes ?? '').not.toMatch(/undefined/);
      expect(b.unpriced, `${w}/${m}`).toEqual([]);
    }
    // 6 mm Baltic birch (Standard default) and 6 mm okoume (Extreme default) are the follow-the-weather picks
    expect(thinSheet(fwStd).priceKey).toBe('baltic-6mm');
    expect(thinSheet(fwExt).priceKey).toBe('okoume-6mm');
    expect([thinSheet(std).priceKey, thinSheet(ext).priceKey]).toEqual(['white-oak-1/4', 'white-oak-1/4']); // the defaults (2026-10-24: the 5 mm white oak plywood as bought, both specs)
    // Peach State's white oak ply and Boulter's okoume are shown as alternatives, not substituted
    expect(PLYWOOD_PRICE['white-oak-1/4'].alternatives![0].usd).toBe(75);
    expect(PLYWOOD_PRICE['okoume-6mm'].alternatives![0].usd).toBe(98);
    expect(PLYWOOD_PRICE['12 mm'].note).toMatch(/Randall Brothers/);
  });
});

describe('the cost pass totals (D-79 to D-83)', () => {
  it('Standard costs about $1,600 and mostly quoted; Extreme about $2,400; the shop stock adds nothing to the estimate', () => {
    expect(bStd.totalUsd).toBeGreaterThan(1350);
    expect(bStd.totalUsd).toBeLessThan(1700); // D-120: $1,663.53 with the solid oak seat back ($1,636.02 with the okoume panel: the extra oak board for the 5/4 pieces that no longer fit); // D-105: the gunwale bands are sawn from 5-3/8 in blanks (more oak than 1-1/2 in strips) // (2026-10-24: 13 mm deck, 5 mm combi-core white oak sides as bought: about $1,579; it was under $1,560 on the 6 mm Baltic birch)
    expect(bExt.totalUsd).toBeGreaterThan(2000);
    expect(bExt.totalUsd).toBeLessThan(2700);
    expect(bStd.estimateShare).toBeLessThan(0.15);
    // the lumber is Peach State's 4/4, 5/4 and 8/4 (D-95)
    const lum = bStd.sections.find((x) => x.id === 'lumber')!.lines;
    expect(lum.map((l) => [l.key, l.unitUsd, l.basis])).toEqual([['4/4', 8.25, 'quoted'], ['5/4', 10, 'quoted'], ['8/4', 12.5, 'quoted']]);
    // the 2:1 U.S. Composites kit with its pumps and the fumed silica by the quart
    expect(lines(bStd).find((l) => l.key === 'silica')!.unit).toBe('qt');
    expect(lines(bStd).find((l) => l.key === 'epoxy-pumps')!.unitUsd).toBe(8.5);
    // the brake bungee is bought by the foot, not by the roll; the D-rings by the 2-pack
    const cord = lines(bStd).find((l) => l.key === 'brake-cord')!;
    expect([cord.unit, cord.unitUsd]).toEqual(['ft', 0.19]);
    expect(lines(bStd).find((l) => l.key === 'lash-point')!.unit).toBe('pack of 2');
    expect(bStd.unpriced).toEqual([]);
    expect(bExt.unpriced).toEqual([]);
  });
});

describe('finishing schedule by spec', () => {
  const sS = finishingSchedule(stdParts, std);
  const sE = finishingSchedule(extParts, ext);

  it('classes each thin sheet as itself by thinSheet(p): 6 mm Baltic birch (Standard) is birch, white oak plywood is not okoume', () => {
    const web = fwStdParts.find((x) => x.id === 'side-L-web')!; // D-80's follow-the-weather sheet
    expect(finishMaterial(web, fwStd)).toBe('birch');
    expect(finishMaterial(fwExtParts.find((x) => x.id === 'side-L-web')!, fwExt)).toBe('okoume');
    expect(finishMaterial(stdParts.find((x) => x.id === 'deck')!, std)).toBe('okoume');
    expect(finishMaterial(stdParts.find((x) => x.id === 'side-L-web')!, std)).toBe('oakPly'); // the defaults (2026-10-24: the 5 mm white oak plywood as bought)
    expect(finishMaterial(extParts.find((x) => x.id === 'side-L-web')!, ext)).toBe('oakPly');
    const oakPly: Params = { ...defaultParams(), thinSheetMaterial: THIN_SHEET.whiteOakPly };
    expect(finishMaterial(buildModel(oakPly).find((x) => x.id === 'side-L-web')!, oakPly)).toBe('oakPly');
    const baltic: Params = { ...defaultParams(), thinSheetMaterial: THIN_SHEET.balticBirch3mm };
    expect(finishMaterial(buildModel(baltic).find((x) => x.id === 'side-L-web')!, baltic)).toBe('birch');
    const a = finishAreas(fwStdParts, fwStd);
    expect(a.birchFt2).toBeGreaterThan(10);
    expect(a.okoumeFt2).toBeGreaterThan(10); // the 12 mm deck and the seat back
    expect(a.plyFt2).toBeCloseTo(a.okoumeFt2 + a.oakPlyFt2 + a.birchFt2, 9);
    expect(a.totalFt2).toBeCloseTo(a.oakFt2 + a.plyFt2, 9);
    expect(finishAreas(fwExtParts, fwExt).oakPlyFt2).toBe(0);
    expect(finishAreas(fwExtParts, fwExt).birchFt2).toBe(0);
    const d = finishAreas(stdParts, std); // the defaults: the white oak plywood sides, the okoume deck and seat back, no birch
    expect(d.oakPlyFt2).toBeGreaterThan(10);
    expect(d.birchFt2).toBe(0);
    expect(d.okoumeFt2).toBeGreaterThan(10);
  });

  it('Standard coats edges, end grain and the deck underside with epoxy; Extreme saturates all the plywood', () => {
    const eS = sS.steps.find((s) => s.id === 'epoxy')!, eE = sE.steps.find((s) => s.id === 'epoxy')!;
    expect(eE.title).toMatch(/saturation coat/);
    expect(eS.title).toMatch(/edges and end grain, and the deck underside/);
    expect(eS.products[0].areaFt2).toBeLessThan(eE.products[0].areaFt2 / 2);
    expect(eS.products[0].areaFt2).toBeCloseTo(sS.glue.epoxyEdgeFt2 + sS.glue.deckUnderFt2 + 2 * sS.areas.oakEndGrainFt2, 0);
    expect(sS.glue.deckUnderFt2).toBeGreaterThan(5);
    expect(sS.epoxy.coatingFlOz).toBeLessThan(sE.epoxy.coatingFlOz * 0.55); // D-120: Standard 8.96 fl oz against Extreme 17.6 (the solid oak panel adds its end grain to Standard and leaves Extreme's saturated plywood; it was 8.64 against 19.52, under half)
  });

  it('Standard topcoat is exterior spar urethane at the can\'s 100 ft2 a quart; Extreme keeps the marine varnish', () => {
    const v = sS.steps.find((s) => s.id === 'varnish')!;
    expect(v.title).toMatch(/Exterior spar urethane/);
    expect(v.products[0].coverageFt2PerQt).toBe(URETHANE_COVERAGE);
    expect(sE.steps.find((s) => s.id === 'varnish')!.products[0].coverageFt2PerQt).toBe(VARNISH_COVERAGE);
    expect(sS.buy.some((b) => /urethane/i.test(b.item))).toBe(true);
    expect(sS.buy.some((b) => /varnish/i.test(b.item) && !/thinner/i.test(b.item))).toBe(false);
    expect(sE.buy.some((b) => /Marine spar varnish/.test(b.item))).toBe(true);
    // 3 coats show, 2 hidden in both
    expect(v.products.map((q) => q.coats)).toEqual([3, 2]);
    expect(urethaneContainers(2.1)).toEqual([{ unit: 'gal', qty: 1, qt: 4 }]); // three quarts cost more than the gallon
    expect(urethaneContainers(1.2)).toEqual([{ unit: 'qt', qty: 2, qt: 2 }]);
    expect(urethaneContainers(4.2).map((c) => `${c.qty} ${c.unit}`)).toEqual(['1 gal', '1 qt']);
  });

  it('D-99: both specs dye the show faces with the one TransTint dye (step 3); with no stain, step 3 is the grain-raising pass and the buy list has no dye', () => {
    for (const sc of [sS, sE]) {
      expect(sc.steps.map((x) => x.id)).toEqual(['offcut-tests', 'sand', 'stain', 'epoxy', 'varnish']);
      const dye = sc.steps.find((x) => x.id === 'stain')!;
      expect(dye.n).toBe(3);
      expect(dye.products).toHaveLength(1);
      expect(dye.products[0].areaFt2).toBeCloseTo(sc.areas.show.totalFt2, 0);
      expect(dye.instructions.join(' ')).toMatch(/the diluted mix on the okoume \(the deck top, the seat back\)/);
      expect(sc.buy.filter((b) => /^TransTint/.test(b.item)).map((b) => `${b.qty} ${b.unit}`)).toEqual(['1 bottle']);
      expect(sc.buy.some((b) => /conditioner|gel stain/i.test(b.item))).toBe(false);
    }
    // no lid lettering by default: no paint marker; with it on, the legend is filled with a paint marker, not enamel
    expect(sS.buy.some((b) => /paint marker/.test(b.item))).toBe(false);
    const sOn = finishingSchedule(buildModel({ ...std, storageLidLettering: 1 }), { ...std, storageLidLettering: 1 });
    expect(sOn.buy.some((b) => /paint marker/.test(b.item))).toBe(true);
    expect(sOn.buy.some((b) => /enamel/i.test(b.item))).toBe(false);
    expect(sS.buy.some((b) => /enamel/i.test(b.item))).toBe(false);
    for (const spec of [WEATHER_SPEC.standard, WEATHER_SPEC.extreme]) {
      const pc: Params = { ...defaultParams(), weatherSpec: spec, stainShowFaces: 0 };
      const sc = finishingSchedule(buildModel(pc), pc);
      expect(sc.steps.map((x) => x.id)).toEqual(['offcut-tests', 'sand', 'grain', 'epoxy', 'varnish']);
      const grain = sc.steps.find((x) => x.id === 'grain')!;
      expect(grain.products).toEqual([]);
      expect(grain.instructions.join(' ')).toMatch(/Skip the stain/);
      expect(sc.buy.some((b) => /stain|conditioner|dye|TransTint/i.test(b.item))).toBe(false);
      expect(sc.steps.map((x) => x.instructions.join(' ')).join(' ')).not.toMatch(/\bdyed?\b(?!, oil and wax)/);
    }
  });

  it('names the thin sheet, not "4 mm okoume", in the offcut, sanding and engraving text', () => {
    const onS = { ...std, storageLidLettering: 1 }; // the engraving text only exists with the lid lettering on
    const t1 = (() => { const k = finishingSchedule(buildModel(onS), onS); return k.steps[0].instructions.join(' ') + k.steps[1].instructions.join(' ') + k.steps.find((s) => s.id === 'engrave')!.instructions.join(' '); })();
    expect(t1).toContain('5 mm white oak plywood'); // (2026-10-24: as bought, both specs)
    expect(t1).not.toMatch(/4 mm/);
    const onE = { ...ext, storageLidLettering: 1 };
    expect(finishingSchedule(buildModel(onE), onE).steps[0].instructions.join(' ')).toContain('5 mm white oak plywood');
    expect(sE.steps[0].instructions.join(' ')).toContain('white oak plywood'); // the default names the sheet without the lid lettering's thickness
    const fE = finishingSchedule(fwExtParts, fwExt); // D-80's follow-the-weather sheet
    const fwOn = { ...fwStd, storageLidLettering: 1 }, kS = finishingSchedule(buildModel(fwOn), fwOn);
    const t2 = kS.steps[0].instructions.join(' ') + kS.steps[1].instructions.join(' ') + kS.steps.find((s) => s.id === 'engrave')!.instructions.join(' ');
    expect(t2).toContain('6 mm Baltic birch');
    expect(t2).not.toMatch(/4 mm/);
    const fwExtOn = { ...fwExt, storageLidLettering: 1 };
    expect(finishingSchedule(buildModel(fwExtOn), fwExtOn).steps[0].instructions.join(' ')).toContain('6 mm okoume');
    expect(fE.steps[0].instructions.join(' ')).toContain('okoume');
  });
});

describe('the adhesive of each glue joint', () => {
  it('Standard: epoxy for the bent laminations, the deck, the fillets and the thickened bedding, and every joint glued in the same glue-up (D-92); Titebond for the wood-to-wood glue-ups', () => {
    expect(standardAdhesive('lamination', 'rail-L', 'rail-L', '')).toBe('epoxy');
    expect(standardAdhesive('lamination', 'side-L-chine', 'side-L-web', 'thickened epoxy')).toBe('epoxy');
    expect(standardAdhesive('lamination', 'deck', 'joist-2', '')).toBe('epoxy');
    expect(standardAdhesive('dado', 'deck', 'transom-rear', '')).toBe('epoxy');
    expect(standardAdhesive('fillet', 'storage-end-aft', 'storage-side-L', 'tape')).toBe('epoxy');
    expect(standardAdhesive('small', 'scupper-rear-L', 'side-L-chine', '3/8" nipple bedded in epoxy')).toBe('epoxy');
    // D-92: glued in the same session as the deck, the deck dado or the band fillets
    expect(standardAdhesive('domino', 'joist-2', 'rail-L', 'epoxy')).toBe('epoxy');
    expect(standardAdhesive('dado', 'bow-bulkhead', 'side-L-web', '')).toBe('epoxy');
    expect(standardAdhesive('tenon', 'rail-L', 'transom-rear', '')).toBe('epoxy');
    expect(standardAdhesive('tenon', 'storage-rim-end-aft', 'storage-rim-side-L', '')).toBe('epoxy');
    // the wood-to-wood glue-ups stay Titebond
    expect(standardAdhesive('lamination', 'axle-hanger-L', 'rail-L', 'side-grain face, epoxy')).toBe('titebond');
    expect(standardAdhesive('lamination', 'transom-backer-L', 'transom-rear', '')).toBe('titebond');
    expect(standardAdhesive('lamination', 'brake-backer-L', 'rail-L', '')).toBe('titebond');
  });

  it('Standard epoxy joints plus Titebond joints cover every joint once; the D-70 face laminations are epoxy', () => {
    const all = glueJointEstimates(stdParts, undefined, std);
    expect(all.filter((g) => g.standard === 'epoxy').length + all.filter((g) => g.standard === 'titebond').length).toBe(all.length);
    expect(glueEpoxyFlOz(stdParts, undefined, std)).toBeCloseTo(all.filter((g) => g.standard === 'epoxy').reduce((a, g) => a + g.flOz, 0), 9);
    expect(glueEpoxyFlOz(stdParts, undefined, ext)).toBeCloseTo(all.reduce((a, g) => a + g.flOz, 0), 9);
    const lam = all.filter((g) => g.a === g.b && /^(beam-F|beam-R|brake-knee|brake-chock)/.test(g.a));
    expect(lam.length).toBeGreaterThanOrEqual(4);
    for (const g of lam) expect(g.standard).toBe('epoxy');
    expect(glueEpoxyFlOz(stdParts)).toBeLessThan(glueEpoxyFlOz(stdParts, undefined, ext)); // without `p` no D-70 lines
    const t = glueTitebond(stdParts, std);
    expect(t.flOz).toBeGreaterThan(1); // D-92 moved the frame, closing and box glue-ups to epoxy
    expect(glueTitebond(extParts, ext)).toEqual({ flOz: 0, joints: 0 });
  });
});

describe('the epoxy kits', () => {
  it('Standard takes the cheapest kit family that covers the resin and shows the others with their totals', () => {
    const ep = lines(bStd).filter((l) => /^epoxy-/.test(l.key) && l.key !== 'epoxy-pumps');
    expect(ep.length).toBeGreaterThan(0);
    const cost = ep.reduce((a, l) => a + l.extUsd, 0);
    const alts = ep[0].alternatives ?? [];
    expect(alts.length).toBeGreaterThanOrEqual(2);
    for (const a of alts) expect(a.usd, a.source).toBeGreaterThanOrEqual(cost - 1e-9);
    expect(ep[0].notes).toMatch(/Alternatives \(not substituted\)/);
    expect(alts.map((a) => a.source).join(' ')).toMatch(/West System/);
    // a small 5:1 kit comes with its pumps; a West kit needs the 300 pumps; the U.S. Composites 2:1 kit needs its own $8.50 set. Whichever is bought, exactly one pump line
    const west = ep.some((l) => /^epoxy-(gallon|quart)$/.test(l.key));
    expect(lines(bStd).filter((l) => l.key === 'epoxy-pumps').length).toBe(west || ep.some((l) => /uscomposites/.test(l.key)) ? 1 : 0);
    expect(ep[0].key).toBe('epoxy-uscomposites-635-2-1'); // D-79: the 635 thin epoxy 2:1 is the cheapest family (96 oz mixed for $53.45 plus pumps)
    expect(ep[0].qty).toBe(1);
    // enough resin
    expect(bStd.consumables.resinFlOz).toBeGreaterThan(20);
    expect(bStd.consumables.resinFlOz).toBeLessThan(bExt.consumables.resinFlOz);
    // Extreme considers the 635 kit too: its 96 oz mixed (64 oz resin at 2:1) is cheaper than the West gallon group, which is listed as the alternative
    const eep = lines(bExt).filter((l) => /^epoxy-/.test(l.key) && l.key !== 'epoxy-pumps');
    expect(eep.map((l) => l.key)).toEqual(['epoxy-uscomposites-635-2-1']);
    expect(eep[0].qty).toBe(Math.ceil((bExt.consumables.epoxyFlOz * 2) / 3 / 64 - 1e-9)); // the resin is 2/3 of the mixed epoxy at 2:1, 64 oz a kit
    expect(eep[0].alternatives!.some((a) => a.source === 'West System')).toBe(true);
    expect(lines(bExt).filter((l) => l.key === 'epoxy-pumps').length).toBe(1);
  });
});

describe('assembly text', () => {
  const sStd = assemblySteps(stdParts, std);
  const sExt = assemblySteps(extParts, ext);
  const textOf = (steps: ReturnType<typeof assemblySteps>): string => steps.map((s) => [s.title, ...s.instructions, ...s.checks, s.clampCure ?? ''].join(' ')).join(' ');

  it('Standard says 304 and urethane and has the Titebond glue card and a one-line glue note on the glue steps; Extreme keeps 316 and varnish', () => {
    const t = textOf(sStd);
    expect(t).not.toMatch(/\b316\b/);
    expect(t).not.toMatch(/\bvarnish/i);
    expect(t).toMatch(/urethane/);
    const glue = sStd.filter((s) => s.kind === 'build' && s.clampCure);
    expect(glue.length).toBeGreaterThan(8);
    expect(flattenInstr([glueCard(std)], stdParts).join(' ')).toMatch(/GLUE CARD[\s\S]*Titebond III/); // the glue card is one box before the steps
    for (const s of glue.filter((q) => !['hang', 'final-fit'].includes(q.id))) expect(s.clampCure, s.id).toMatch(/glue card/); // hang and final-fit use sealant and bedding
    expect(glue.some((s) => /Titebond III/.test(s.clampCure!))).toBe(true);
    expect(glue.some((s) => !/Titebond/.test(s.clampCure!))).toBe(true); // a step with no Titebond joint says nothing about Titebond
    expect(sStd.find((s) => s.id === 'seal')!.instructions.join(' ')).toMatch(/Weather spec: Standard/);
    expect(textOf(sExt)).toMatch(/\b316\b/);
    expect(textOf(sExt)).toMatch(/varnish/i);
    expect(textOf(sExt)).not.toMatch(/Titebond/);
    expect(sExt.find((s) => s.id === 'seal')!.instructions.join(' ')).toMatch(/ONLY the deck underside and edges/);
  });

  it('rewrites 316 and varnish words', () => {
    expect(standardText('2 x 1/4" 316 bolts; varnished, Varnish dry, varnishing the varnish')).toBe('2 x 1/4" 304 bolts; coated, Urethane dry, coating the urethane');
  });
});

describe('the build book', () => {
  it('shows the active spec, the comparison line and the difference by section', () => {
    const html = buildBookHtml(new BuildData(stdParts, std, { date: '2026-10-12' }));
    expect(html).toContain('Weather spec: Standard');
    expect(html).toContain('Extreme adds $');
    expect(html).toContain('Extreme minus Standard');
    expect(html).toContain('5 mm white oak plywood'); // (2026-10-24: as bought)
    expect(html).toContain('shop stock');
    expect(html).not.toMatch(/marine okoume \(BS 1088\), 4 × 8 ft/);
    const htmlE = buildBookHtml(new BuildData(extParts, ext, { date: '2026-10-12' }));
    expect(htmlE).toContain('Weather spec: Extreme weather');
  });
});

describe('cost critic round 2: Standard metal, notes, shipping and tax', () => {
  const metalLines = (b: Bom): BomLine[] => b.sections.find((x) => x.id === 'metal')!.lines;

  it('Standard prices its stainless stock at the researched 304 pieces, not the 316 rows', () => {
    // the cut-list section reads "18-8 (304) stainless ...": the 316 guard once missed it
    expect(metalPrice('18-8 (304) stainless flat bar 1/4" x 2"', 'standard')!.packUsd).toBe(19.95);
    expect(metalPrice('18-8 (304) stainless flat bar 1/8" x 2"', 'standard')!.packUsd).toBe(9.23);
    expect(metalPrice('18-8 (304) stainless angle 1-1/2" x 1-1/2" x 1/8"', 'standard')!.packUsd).toBe(7.75);
    expect(metalPrice('316 stainless flat bar 1/4" x 2"', 'standard')!.packUsd).toBe(19.95); // a 316 section text reaches the same 304 row under Standard
    expect(metalPrice('316 stainless flat bar 1/4" x 2"', 'extreme')!.usd).toBeCloseTo(23.28, 2); // Extreme keeps the 316 price
    const std = metalLines(bStd);
    const ext = metalLines(bExt);
    const ext316 = (re: RegExp): BomLine => ext.find((l) => re.test(l.key))!;
    const std304 = (re: RegExp): BomLine => std.find((l) => re.test(l.key))!;
    expect(std304(/flat bar 1\/4" x 2"/).extUsd).toBe(19.95);
    expect(std304(/flat bar 1\/8" x 2"/).extUsd).toBe(9.23);
    expect(std304(/angle/).extUsd).toBe(7.75);
    expect(std304(/flat bar 1\/4" x 2"/).basis).toBe('quoted');
    expect(std304(/flat bar 1\/8" x 1-1\/4"/).basis).toBe('estimate'); // no 304 1/8" x 1-1/4" bar was found
    // each Standard 304 line is cheaper than its 316 line, and the three together are about $25 less than the old 85 % estimates plus 316 pieces
    for (const re of [/flat bar 1\/4" x 2"/, /flat bar 1\/8" x 2"/, /angle/]) expect(std304(re).extUsd, String(re)).toBeLessThan(ext316(re).extUsd);
    for (const l of std.filter((q) => /stainless/.test(q.key) && !/1\/16/.test(q.key))) expect(l.notes ?? '', l.key).not.toMatch(/85 %|no 304 stock was researched/);
  });

  it('the Baltic birch price note makes no ply or glue claim the vendor list does not', () => {
    const note = PLYWOOD_PRICE['baltic-6mm'].note ?? '';
    expect(note).not.toMatch(/\b5 ply\b/);
    expect(note).toMatch(/Count the plies at an edge \(5 expected; the side-web margin assumes 5-ply\), measure 6\.0 to 6\.5 mm, and ask the glue/);
  });

  it('every total says it excludes shipping and tax, and the orders that ship are named', () => {
    for (const b of [bStd, bExt]) {
      expect(b.totalsText).toMatch(/, excluding shipping and tax$/);
      expect(b.csv).toContain('excluding shipping and tax');
      expect(b.shippingNote).toMatch(/Shipping and sales tax are not in any price/);
      for (const v of ['U.S. Composites', 'Speedy Metals', 'Online Metals', 'Bolt Depot', 'Knot & Rope Supply', 'Bicycle Warehouse']) expect(b.shippingVendors.join('|'), v).toContain(v);
      expect(b.shippingNote).not.toMatch(/\$\d/); // no shipping number is invented
    }
    expect(lines(bStd).every((l) => !/^(shipping|tax)/i.test(l.key))).toBe(true);
    const book = buildBookHtml(new BuildData(stdParts, std, { date: '2026-10-14' }));
    expect(book).toMatch(/excluding shipping and tax/);
    expect(book).toContain('These orders ship, so freight is extra');
  });

  it('prices that have no source behind them are estimates', () => {
    for (const b of [bStd, bExt]) {
      const by = (k: string): BomLine => lines(b).find((l) => l.key === k)!;
      expect(by('brake-foot-tread').basis).toBe('estimate');
      expect(by('flag-tube').basis).toBe('estimate');
    }
  });

  it('a single epoxy kit with a thin margin says to plan a second kit or a top-up', () => {
    const e = lines(bExt).find((l) => /^epoxy-uscomposites/.test(l.key))!;
    const spare = (e.qty * 96 - bExt.consumables.epoxyFlOz) / (e.qty * 96);
    if (spare < 0.15) expect(e.notes).toMatch(/Thin margin[\s\S]*second kit, or a quart of epoxy as a top-up/);
    else expect(e.notes).not.toMatch(/Thin margin/);
  });

  it('stale text is gone: no wip path in prices, no Sipo in the Standard Domino note, hook-and-loop key', () => {
    const k = (b: Bom, key: string): BomLine | undefined => lines(b).find((l) => l.key === key);
    const dom = lines(bStd).filter((l) => /^Domino/.test(l.key));
    expect(dom.length).toBeGreaterThan(0);
    for (const l of dom) expect(`${l.notes} ${l.description}`, l.key).not.toMatch(/sipo/i);
    expect(k(bStd, 'dual-lock')).toBeUndefined();
    const hl = k(bStd, 'hook-and-loop')!;
    expect(hl.notes).toMatch(/BOTH a hook strip and a loop strip/);
    expect(hl.notes).toMatch(/4 ft of 2" hook and 4 ft of 2" loop/);
    expect(k(bStd, 'seat-hinge')!.notes).toMatch(/leaf width and screw holes against the three-insert pattern/);
    expect(k(bExt, 'lash-point')!.notes).toMatch(/estimate; no source; rating unverified/i);
  });
});
