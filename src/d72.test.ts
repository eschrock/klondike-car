/**
 * D-72 (fewer fastener sizes, stock bolt lengths), D-73 (the thin-sheet material and the weather spec) and the D-71 follow-ups (Eric chose the solid 5/8 in rod). Each block pins one change:
 * the wood-screw list (three sizes, every screw inside its stack with its bite), the bolt lengths, the three thin sheets end to end (thickness, bands, dados, box, lid, signs, mass, the web row,
 * the nesting sheet, the cut list, the price), the weather mapping, the rod, and the numbers at the defaults.
 */
import { describe, expect, it } from 'vitest';
import { KNEE_MOUNT, PARAM_DEFS, THIN_SHEET, WEATHER_SPEC, defaultParams, derived, thinSheet, thinSheetKey, validateParams, type Params } from './params';
import { buildModel } from './model';
import { computeLayout } from './model/layout';
import { totalMass } from './model/mass';
import { worldAABB } from './model/bounds';
import { allPlyBlanks, plySheets } from './model/sheets';
import { CARRIAGE_STOCK_IN, EYE_BOLT_STOCK_IN, STD_WOOD_SCREWS, pickWoodScrew, screwFitOk, stockBoltFit } from './model/rear-mount';
import { runChecks } from './analysis';
import { cargoCapacity } from './analysis/cargo-capacity';
import { riderSweep } from './analysis/rider-sweep';
import { nestPlywood } from './build/nesting';
import { cutList } from './build/cutlist';
import { bom } from './build/bom';
import { PLYWOOD_PRICE, METAL_PRICE_PER_FT } from './build/prices';
import { verifyChecklist } from './build/verify';
import { assemblySteps } from './build/assembly';
import { PRE_D72 } from './test-fixtures';

const defaults = defaultParams();
const withMat = (m: number): Params => ({ ...defaults, thinSheetMaterial: m });
const OAK = THIN_SHEET.whiteOakPly, OKOUME = THIN_SHEET.okoumeMarine, BALTIC = THIN_SHEET.balticBirch3mm, BALTIC6 = THIN_SHEET.balticBirch6mm; // D-80: the default (Standard) thin sheet is the 6 mm Baltic birch
// 2026-10-24: the defaults are now the sheets as bought (white oak thin sheet, 13 mm deck, 5 mm combi-core white oak values). The D-73 / D-80 thin-sheet rules
// and the material comparisons are pinned on the design they were written for: follow the weather (Standard = 6 mm Baltic birch), the 12 mm deck and the D-73 white oak estimates
const D80_SHEETS: Partial<Params> = { thinSheetMaterial: THIN_SHEET.followWeather, deckPlyIn: 0.472, seatBackPlyIn: 0.472, seatBackThickIn: 0.472, whiteOakPlyThickIn: 0.21, whiteOakPlyDensityPcf: 40, whiteOakPlyMoePsi: 1100000, whiteOakPlyMorPsi: 5500, whiteOakPlyMoePerpPsi: 500000, whiteOakPlyMorPerpPsi: 2750 };
const base80 = { ...defaults, ...D80_SHEETS } as Params;
const sizeKey = (s: string): string | null => /^(?:\d+ [x×] )?(#\d+) [×x] ([\d-/]+)/.exec(s)?.slice(1, 3).join(' x ') ?? null;

describe('D-72: three wood-screw sizes, every screw inside its stack with its bite', () => {
  for (const [name, p] of [['6 mm Baltic birch (the default, D-80)', defaults], ['white oak ply', withMat(OAK)], ['6 mm okoume', withMat(OKOUME)], ['3 mm Baltic', withMat(BALTIC)]] as const) {
    const parts = buildModel(p);
    const screws = parts.flatMap((x) => (x.joints ?? []).filter((j) => j.type === 'screw' && j.fit).map((j) => ({ id: x.id, j })));
    it(`${name}: the wood screws are #8 x 5/8, #8 x 1-1/4 and #8 x 2-1/2 only (D-82: all #8; at most 4 sizes), none longer than its stack, none shorter than its bite`, () => {
      expect(screws.length).toBeGreaterThan(30);
      const sizes = new Set(screws.map(({ j }) => `#${j.fit!.gauge} x ${j.fit!.lenIn}`));
      expect(sizes.size).toBeLessThanOrEqual(4);
      expect([...sizes].sort()).toEqual(['#8 x 0.625', '#8 x 1.25', '#8 x 2.5']);
      for (const { id, j } of screws) {
        const x = j.fit!;
        expect(STD_WOOD_SCREWS.some((s) => s.gauge === x.gauge && s.lenIn === x.lenIn), `${id} -> ${j.to}`).toBe(true);
        expect(x.lenIn, `${id} -> ${j.to} is no longer than its stack`).toBeLessThanOrEqual(x.gripIn + x.receivingIn + 1e-9);
        expect(x.lenIn - x.gripIn, `${id} -> ${j.to} bites at least ${x.minBiteIn}`).toBeGreaterThanOrEqual(x.minBiteIn - 1e-6);
        expect(x.lenIn - x.gripIn, `${id} -> ${j.to} stops short of the far face`).toBeLessThanOrEqual(x.receivingIn - 1 / 16 + 1e-6);
        expect(screwFitOk(x), `${id} -> ${j.to}`).toBe(true);
        expect(sizeKey(j.size ?? ''), `${id} -> ${j.to}: the joint text names the size the BOM reads`).toBe(`#${x.gauge} x ${x.lenIn === 0.625 ? '5/8' : x.lenIn === 1.25 ? '1-1/4' : '2-1/2'}`);
      }
    });
  }
  it('the BOM wood-screw lines: #8 x 5/8, #8 x 1-1/4, #8 x 2-1/2 (D-82) and the lid-batten screw (bom.ts) are all there is; the old 12 sizes are gone', () => {
    const parts = buildModel(defaults);
    const b = bom(parts, defaults);
    const woods = b.sections.flatMap((s) => s.lines).filter((l) => /wood screw/.test(l.key)).map((l) => /#\d+ x [\d-/]+/.exec(l.key)![0]);
    expect(new Set(woods).size).toBeLessThanOrEqual(4);
    for (const w of ['#8 x 5/8', '#8 x 1-1/4', '#8 x 2-1/2']) expect(woods, w).toContain(w);
    for (const gone of ['#10 x 1', '#10 x 2', '#8 x 3/8', '#8 x 1/2', '#8 x 1', '#6 x 3/8', '#6 x 3-1/2', '#10 x 1-1/4', '#6 x 2-1/2' /* D-82: the #8 x 2-1/2 replaces it */]) expect(woods.filter((w) => w === gone), gone).toEqual([]);
  });
  it('the rail-to-chine screw is ONE length (#8 x 2-1/2, D-82); the head is counterbored 1 in up the 3 in rail so the tip still bites 1/2 in, and the forward 1.87 in rail bites 5/8 in', () => {
    const rail = buildModel(defaults).find((x) => x.id === 'rail-L')!;
    const js = rail.joints!.filter((j) => j.type === 'screw');
    expect(js.length).toBe(2);
    expect(new Set(js.map((j) => j.fit!.lenIn))).toEqual(new Set([2.5]));
    const deep = js.find((j) => /counterbore the head 1" up the rail/.test(j.size!))!;
    expect(deep.fit!.lenIn - deep.fit!.gripIn).toBeCloseTo(0.5, 6);
    expect(deep.count).toBe(7); // D-81: a screw in every gap between the tie stations (there are no Dominos to skip); it was 4 in every other gap
    const shallow = js.find((j) => /no counterbore needed/.test(j.size!))!;
    expect(shallow.fit!.lenIn - shallow.fit!.gripIn).toBeCloseTo(0.6745, 3); // 2026-10-24: 0.6745 (13 mm deck as bought: the rail is 0.04 in shallower); 0.6345 with the 12 mm deck
  });
  it('pickWoodScrew takes the shortest standard length of the gauge that bites and stays inside', () => {
    expect(pickWoodScrew(8, 0.06, 0.75).lenIn).toBe(0.625); // a hinge leaf into a 3/4 in lid frame
    expect(pickWoodScrew(8, 0.27, 1).lenIn).toBe(1.25); // a leaf and a plywood end into a 1 in backer: 5/8 bites only 0.35 (and 1-1/4 pokes through a 1 in backer: the backer is 1-1/4)
    expect(pickWoodScrew(8, 0.27, 1.25).lenIn).toBe(1.25);
    expect(screwFitOk(pickWoodScrew(8, 0.27, 1.25))).toBe(true);
    expect(screwFitOk(pickWoodScrew(8, 0.27, 1))).toBe(false);
    expect(pickWoodScrew(8, 0.125, 1.5, 0.875).lenIn).toBe(1.25); // the lash plate: the lash-load row counts 0.875 in of thread
  });
  it('hardware into thin stock is #8 x 5/8: the lid hinges into the lid frame and the fixed strip (D-89), the sash lock bodies into the aft rail and their keepers into the lock blocks (D-119); the flag tube takes no screws', () => {
    const parts = buildModel(defaults);
    const get = (id: string) => parts.find((x) => x.id === id)!;
    expect(get('storage-hinge-L').joints!.find((j) => j.to === 'storage-rim-end-fore')!.size).toMatch(/^#8 × 5\/8 /);
    expect(get('storage-hinge-L').joints!.find((j) => j.to === 'storage-strip')!.size).toMatch(/^#8 × 5\/8 /);
    expect(get('storage-sash-lock-L').joints![0].size).toMatch(/^#8 × 5\/8 /); // D-119: the sash lock body into the lid frame's aft rail
    expect(get('storage-lock-keeper-L').joints![0].size).toMatch(/^#8 × 5\/8 /); // D-119: its keeper into the oak block on the transom
    expect(get('flag-tube').joints!.some((j) => j.type === 'screw')).toBe(false);
    expect(get('flag-block-top').joints!.some((j) => j.type === 'screw')).toBe(false);
    // the brake: pivot block, shoe and pad all take the #8 x 1-1/4 (the old #10 x 2 shoe screw ran 0.37 in through the 7/8 in flap)
    for (const id of ['brake-pivot-block-L', 'brake-shoe-L', 'brake-pad-L']) for (const j of get(id).joints!.filter((q) => q.type === 'screw' && q.fit)) expect(j.size, id).toMatch(/#8 × 1-1\/4/);
    // the lash plates (D-76: through-bolted, no wood screws; D-83: 1/4-20 bolts) and the roll pads; the rib knees take the #8 x 2-1/2 (D-82)
    expect(get('lash-L1').joints![0].size).toMatch(/^1\/4-20 x 2" /); // D-83: two 1/4-20 button-head bolts a D-ring (it was #8-32)
    expect(get('side-rib-knee-L2').joints!.find((j) => j.type === 'screw')!.size).toMatch(/^#8 × 2-1\/2 /);
    expect(get('roll-pad-L').joints![0].size).toMatch(/2 × #8 × 1-1\/4 /);
    expect(get('king-thrust').joints!.find((j) => j.type === 'screw')!.size).toMatch(/3 × #8 × 1-1\/4 /);
  });
  it('the lash row passes (D-76: through-bolts; D-83: 0.61 at the 233 lbf D-ring rating, 0.77 at 300 lbf), and the brake pivot-block row too', () => {
    const cs = runChecks(defaults, { includeTruck: false });
    expect(cs.find((c) => c.id === 'lash-load')!.util!).toBeCloseTo(0.605, 2); // D-118: 0.605 (the box rib sits 0.13 in further aft, on a stiffer base; was 0.673); 2026-10-24: 0.673 (13 mm deck, 5 mm combi-core white oak sides as bought); D-85: 0.664 (the box rib moved aft, a softer base); D-83: 0.605 with the 233 lbf D-ring load (0.767 at 300 lbf)
    expect(cs.find((c) => c.id === 'lash-load')!.status).toBe('pass');
    expect(cs.find((c) => c.id === 'brake-pivot')!.status).toBe('pass');
    expect(cs.find((c) => c.id === 'brake-flap')!.status).toBe('pass');
  });
});

describe('D-72: bolts and eye bolts at stock lengths', () => {
  const parts = buildModel(defaults);
  const boltSizes = (re: RegExp): Set<string> => new Set(parts.flatMap((x) => (x.joints ?? []).filter((j) => j.type === 'bolt' && re.test(j.size ?? '')).map((j) => /(?:0\.\d+"|\d\/\d+-\d+) [×x] ([\d-/]+)/.exec(j.size!)?.[1] ?? '?')));
  it('1/4-20: the hanger and the hold-down upright bolts are the same 2-1/4 (leg + hanger + rail); the others are the T-nut 1-1/2 (cut to 1-3/8), the grips 2, the beam 3', () => {
    const hd = parts.find((x) => x.id === 'beam-hold-down-L')!;
    expect(hd.joints!.find((j) => /axle-hanger/.test(j.to))!.size).toMatch(/^0\.25" × 2-1\/4 .*through the upright leg, the hanger and the rail/);
    expect(hd.joints!.find((j) => j.to === 'beam-R')!.size).toMatch(/^0\.25" × 2-3\/4 /); // D-74: 2-3/4 through the 2-1/8 in beam (3 through the 2-1/4 in beam before)
    // one bolt per position, recorded once (on the angle): the hanger carries no bolt joint of its own, so the BOM does not count the pair twice
    expect(parts.find((x) => x.id === 'axle-hanger-L')!.joints!.some((j) => j.type === 'bolt')).toBe(false);
    expect([...boltSizes(/^0\.25"|1\/4-20/)].sort()).toEqual(['1-1/2', '2', '2-1/4', '2-3/4']); // 5 lengths before (1-1/4, 1-1/2, 2, 2-1/4, 3): four is what the stacks allow
  });
  it('3/8-16 hex bolts: two lengths (the clamp plates 3-1/4, the brake knees 4); the carriage bolt is the stock 6-1/2 (6 stops 1/16 in short of the top of the nylock nut)', () => {
    expect([...boltSizes(/0\.38" [×x] [\d-/]+ (?:316|18-8 \(304\) stainless) hex bolts|0\.38" x [\d-/]+" (?:316|18-8 \(304\) stainless) hex bolts/)].filter((s) => s !== '?').sort()).toEqual(['3-1/4', '4']);
    const fit = stockBoltFit(3 + 2.5, 0.375, 1, CARRIAGE_STOCK_IN);
    expect(fit.needIn).toBeCloseTo(5.5 + 0.0625 + 0.5 + 1.5 / 16, 6);
    expect(fit.stockIn).toBe(6.5);
    expect(fit.pastNutIn).toBeLessThan(0.5);
    expect(6 - 5.5 - 0.0625).toBeLessThan(0.5); // the 6 in bolt: the tip is below the top of the 0.5 in nut
    const tongue = parts.find((x) => x.id === 'bridle-tongue')!.joints!.find((j) => j.type === 'bolt' && j.to === 'beam-F')!;
    expect(tongue.size).toMatch(/0\.38" × 6-1\/2 (?:316|18-8 \(304\) stainless) carriage bolts/);
    expect(parts.find((x) => x.id === 'beam-F')!.joints!.filter((j) => /carriage/.test(j.size ?? '')).every((j) => /6-1\/2/.test(j.size!))).toBe(true);
  });
  it('shoulder eye bolts: 4-1/2 for the axle beam (it needs 3.16: cut to 3-1/4 after fitting), 2-1/2 for the chain joist (it needs 1.97)', () => {
    const beam = stockBoltFit(defaults.frontBeamThicknessIn, defaults.steerEyeBoltDiaIn, 1, EYE_BOLT_STOCK_IN);
    const anchor = stockBoltFit(defaults.chainJoistThickIn, defaults.steerEyeBoltDiaIn, 2, EYE_BOLT_STOCK_IN);
    expect(beam.needIn).toBeCloseTo(2.5 + 0.0625 + 0.5 + 1.5 / 16, 6); // 3.16
    expect(beam.stockIn).toBe(4.5);
    expect(beam.pastNutIn).toBeCloseTo(4.5 - 3.0625, 6); // 1.44 in of thread: too long
    expect(beam.cutToIn).toBe(3.25);
    expect(anchor.needIn).toBeCloseTo(1.25 + 0.125 + 0.5 + 1.5 / 16, 6); // 1.97
    expect(anchor.stockIn).toBe(2.5);
    expect(anchor.cutToIn).toBe(2);
    expect(parts.find((x) => x.id === 'steer-eye-L')!.sourcing!.vendor).toMatch(/3\/8" x 4-1\/2" stock, cut to 3-1\/4" under the shoulder after fitting \(1\.44" of thread/);
    expect(parts.find((x) => x.id === 'steer-anchor-L')!.sourcing!.vendor).toMatch(/3\/8" x 2-1\/2" stock/);
    // neither bolt reaches the wheel (the inner tire face is at 13.25 in, the eyes at 8 in), and the cut bolt stands 0.09 in past the nut
    expect(defaults.steerChainBeamYIn + 0.5).toBeLessThan(defaults.frontTrackIn / 2 - defaults.tireWidthIn / 2);
  });
});

describe('D-73: the thin-sheet material and the weather spec', () => {
  const withMat = (m: number): Params => ({ ...base80, thinSheetMaterial: m }); // the D-80 design (D80_SHEETS), not the bought-sheet defaults
  it('the params: weatherSpec (Standard 0, Extreme 1) and thinSheetMaterial (follow the weather setting, white oak, okoume, 3 mm Baltic, 6 mm Baltic) with their notes and statuses', () => {
    expect(defaults.weatherSpec).toBe(WEATHER_SPEC.standard);
    expect(defaults.thinSheetMaterial).toBe(THIN_SHEET.whiteOakPly); // 2026-10-24: the white oak sheet Eric bought (it was follow the weather)
    expect(PARAM_DEFS.thinSheetMaterial.status).toBe('locked');
    expect(PARAM_DEFS.weatherSpec.options!.map((o) => o.value)).toEqual([0, 1]);
    expect(PARAM_DEFS.weatherSpec.note).toMatch(/garage-kept, used a few times a year, gets wet at most at a rainy derby \(Eric, 2026-10-12\)/);
    expect(PARAM_DEFS.weatherSpec.note).toMatch(/stored outside or near salt/);
    expect(PARAM_DEFS.thinSheetMaterial.options!.map((o) => o.label)).toEqual(['Follow the weather setting', '1/4" white oak plywood', '6 mm okoume marine', '1/8" (3 mm) Baltic birch', '6 mm (1/4") Baltic birch']); // D-80: the okoume option and the new 6 mm Baltic
    // 2026-10-24: the sheet as bought: 5 mm measured (was 0.21 in, verify), the combi-core estimates (verify until a break test)
    expect(PARAM_DEFS.whiteOakPlyThickIn.default).toBe(0.197);
    expect(PARAM_DEFS.whiteOakPlyThickIn.status).toBe('locked');
    expect(PARAM_DEFS.whiteOakPlyThickIn.note).toMatch(/calipers 4\.95 to 5\.00 mm/);
    expect(PARAM_DEFS.whiteOakPlyDensityPcf.default).toBe(45);
    expect(PARAM_DEFS.whiteOakPlyDensityPcf.note).toMatch(/combi-core/);
    expect(PARAM_DEFS.whiteOakPlyMoePsi.status).toBe('assumed'); // D-100: an estimate with margin, not a check
    expect(PARAM_DEFS.whiteOakPlyMoePsi.note).toMatch(/ESTIMATE/);
    expect(PARAM_DEFS.whiteOakPlyMorPsi.note).toMatch(/ESTIMATE/);
    expect(PARAM_DEFS.balticThinThickIn.default).toBe(0.118);
    // D-80: the note names the sheets and the follow-the-weather rule; the prices live in prices.ts (PLYWOOD_PRICE)
    expect(PARAM_DEFS.thinSheetMaterial.note).toMatch(/Standard is 6 mm \(1\/4 in\) Baltic birch/);
    expect(PARAM_DEFS.thinSheetMaterial.note).toMatch(/Extreme is 6 mm okoume BS 1088/);
    expect(PARAM_DEFS.thinSheetMaterial.note).toMatch(/1\/4 in white oak plywood \(about 0\.21 in real, interior glue\)/);
    expect(PARAM_DEFS.thinSheetMaterial.note).toMatch(/3 mm Baltic birch \(0\.118 in, 5 x 5 ft sheet\)/);
    expect(PARAM_DEFS.balticSixThickIn.default).toBe(0.236);
    expect(PARAM_DEFS.balticSixThickIn.status).toBe('assumed'); // D-100: the sheet is calipered at its assembly step
    expect(PARAM_DEFS.balticSixThickIn.note).toMatch(/MEASURE THE SHEET/);
    expect(defaults.birchDensityPcf).toBe(42);
  });
  it('"follow the weather setting": Standard is 6 mm Baltic birch (D-80; it was white oak plywood), Extreme weather is 6 mm okoume; an explicit choice wins', () => {
    expect(thinSheetKey(defaults)).toBe(OAK); // 2026-10-24: the bought white oak is an explicit choice, so it wins in both specs
    expect(thinSheetKey({ ...defaults, weatherSpec: WEATHER_SPEC.extreme })).toBe(OAK);
    expect(thinSheet(defaults)).toMatchObject({ thicknessIn: 0.197, densityPcf: 45, priceKey: 'white-oak-1/4' });
    expect(thinSheetKey(base80)).toBe(BALTIC6);
    expect(thinSheetKey({ ...base80, weatherSpec: WEATHER_SPEC.extreme })).toBe(OKOUME);
    expect(thinSheetKey({ ...base80, weatherSpec: WEATHER_SPEC.extreme, thinSheetMaterial: BALTIC })).toBe(BALTIC);
    expect(thinSheetKey({ ...base80, thinSheetMaterial: OAK, weatherSpec: WEATHER_SPEC.extreme })).toBe(OAK);
    expect(thinSheet({ ...base80, weatherSpec: WEATHER_SPEC.extreme }).thicknessIn).toBe(0.236);
    expect(thinSheet(base80)).toMatchObject({ thicknessIn: 0.236, densityPcf: 42, sheetWidthIn: 48, sheetLengthIn: 96, priceKey: 'baltic-6mm' });
    expect(thinSheet(withMat(OAK))).toMatchObject({ thicknessIn: 0.21, densityPcf: 40, sheetWidthIn: 48, sheetLengthIn: 96, priceKey: 'white-oak-1/4' });
    expect(thinSheet(withMat(BALTIC))).toMatchObject({ thicknessIn: 0.118, densityPcf: 42, sheetWidthIn: 60, sheetLengthIn: 60, priceKey: 'baltic-3mm' });
    expect(thinSheet(withMat(OKOUME))).toMatchObject({ thicknessIn: 0.236, densityPcf: 33, sheetWidthIn: 48, sheetLengthIn: 96, priceKey: 'okoume-6mm' });
    expect(thinSheet({ ...base80, ...PRE_D72 } as Params)).toMatchObject({ thicknessIn: 0.157, nominal: '4 mm', priceKey: 'okoume-6mm' }); // the 4 mm okoume (PRE_D72) is still built; the BOM prices it as 'okoume-4mm' (bom.ts)
    expect(derived(base80).thinPlyIn).toBe(0.236);
    expect(derived(defaults).thinPlyIn).toBe(0.197); // 2026-10-24: the bought 5 mm white oak
    expect(derived(defaults).plyDensityPcf).toBe(33); // the 12 mm deck and seat back stay marine okoume
  });

  for (const [name, m, t, dens, band] of [['white oak plywood', OAK, 0.21, 40, 0.2075], ['6 mm okoume', OKOUME, 0.236, 33, 0.1945], ['3 mm Baltic birch', BALTIC, 0.118, 42, 0.2535], ['6 mm Baltic birch (the Standard default, D-80)', BALTIC6, 0.236, 42, 0.1945]] as const) {
    describe(name, () => {
      const p = withMat(m);
      const parts = buildModel(p);
      const get = (id: string) => parts.find((x) => x.id === id)!;
      it('the web, the dados, the bands, the lid and the signs all follow (D-118: the box walls are oak) the thickness', () => {
        const L = computeLayout(p);
        expect(L.sideBand).toBeCloseTo(band, 4); // (side - web) / 2
        expect(2 * L.sideBand + t).toBeCloseTo(L.side, 9);
        for (const tag of ['L', 'R']) {
          for (const id of [`side-${tag}-chine`, `side-${tag}-chine-in`, `side-${tag}-gunwale`, `side-${tag}-gunwale-in`]) expect(get(id).stock!.t).toBeCloseTo(band, 4);
          expect(get(`side-${tag}-web`).stock!.t).toBeCloseTo(t, 6);
        }
        const lid = worldAABB(get('storage-lid'));
        expect(lid.max[2] - lid.min[2]).toBeCloseTo(t, 6);
        // D-113: the signs are their own two 1/8 in layers, whatever the thin sheet is
        for (const id of ['sign-base-L', 'sign-art-L']) expect(get(id).stock!.t).toBeCloseTo(p.signLayerIn, 6);
        for (const id of ['storage-side-L', 'storage-end-fore']) expect(get(id).stock!.t).toBeCloseTo(p.storageWallThickIn, 6); // D-118: the box walls are solid oak, whatever the thin sheet is
        expect(get('deck').stock!.t).toBeCloseTo(0.472, 6); // the 12 mm deck stays marine
        expect(get('seat-back-panel').stock!.t).toBeCloseTo(0.472, 6);
        // the web dado is the thin sheet + the slop
        const dado = get('side-L-chine').joints!.concat(get('transom-rear').joints!).find((j) => j.type === 'dado' && /web|panel/i.test(`${j.to} ${j.size}`));
        expect(dado).toBeDefined();
      });
      it('the thin parts weigh their density: 3 pieces, the two webs and the lid (D-118: the box walls are solid oak now; the signs are their own 1/8 in layers, D-113)', () => {
        const thin = parts.filter((x) => x.kind === 'sheet' && x.stock && x.stock.t < 0.3 && !/^sign-/.test(x.id));
        expect(thin.length).toBe(3); // D-118: was 7 (the thin-ply box sides and ends are solid oak now)
        for (const x of thin) {
          expect(x.material).toBe(thinSheet(p).material);
          const area = x.stock!.w * x.stock!.l; // the blank, in²: an upper bound of the part
          expect(x.massLb).toBeLessThan((area * t * dens) / 1728 + 0.5);
        }
        const lidMass = get('storage-lid').massLb;
        const lb = worldAABB(get('storage-lid'));
        const vol = (lb.max[0] - lb.min[0]) * (lb.max[1] - lb.min[1]) * (lb.max[2] - lb.min[2]);
        expect(lidMass).toBeCloseTo((vol / 1728) * dens + (2 * (lb.max[0] - lb.min[0]) * (lb.max[1] - lb.min[1]) + 2 * (lb.max[2] - lb.min[2]) * ((lb.max[0] - lb.min[0]) + (lb.max[1] - lb.min[1]))) / 144 * p.finishLbPerFt2, 3);
        expect(get('deck').material).toBe('okoume marine plywood');
      });
      it('the side-web row uses the material ACROSS its face grain (D-76): kick / lean on the bare web; everything but the 3 mm Baltic passes (D-80: the 6 mm sheets pass; the 4 mm okoume failed)', () => {
        const row = runChecks(p, { includeTruck: false }).find((c) => c.id === 'side-web')!;
        expect(row.status).toBe(m === BALTIC ? 'fail' : 'pass'); // D-76 finding: the 3-ply webs are weak across the grain; D-80: the 5-ply 6 mm sheets are not
        expect(row.label).toContain(thinSheet(p).nominal);
        expect(row.how).toContain(`${(t * 25.4).toFixed(1)} mm`);
        expect(row.details![0].limit).toBeCloseTo(((m === OAK ? p.whiteOakPlyMorPerpPsi : m === OKOUME ? p.okoumeMorPerpPsi : m === BALTIC6 ? p.balticSixMorPerpPsi : p.balticThinMorPerpPsi) * p.wetServiceFactorStrength) / p.woodSafetyFactor, 6);
      });
      it('validates clean; nests on one sheet of its own size with no grain turned; the cut list and the BOM name the sheet and its price', () => {
        expect(validateParams(p).filter((i) => i.severity !== 'info')).toEqual([]);
        const nest = nestPlywood(parts, p);
        expect(nest.unplaced).toEqual([]);
        expect(nest.grainTurned).toEqual([]);
        const thinSheetNested = nest.sheets.find((s) => s.label === thinSheet(p).name)!;
        expect(thinSheetNested).toBeDefined();
        expect([thinSheetNested.widthIn, thinSheetNested.lengthIn]).toEqual([thinSheet(p).sheetWidthIn, thinSheet(p).sheetLengthIn]);
        expect(nest.sheets.filter((s) => s.thicknessMm === thinSheetNested.thicknessMm).length).toBe(1);
        const signsOnIt = Math.round(t * 25.4) === 3 ? 4 : 0; // D-113: the four 1/8 in sign layers share the 3 mm Baltic thin sheet; on the others they have a 3 mm sheet of their own
        expect(thinSheetNested.placements.length).toBe(3 + signsOnIt); // D-118: 3 (two webs and the lid), was 7
        const blanks = allPlyBlanks(parts, p);
        for (const b of blanks) expect(b.fits, b.id).toBe(true);
        expect(plySheets(blanks)).toEqual({ [Math.round(t * 25.4)]: 1, 12: 1, 3: 1 });
        const cl = cutList(parts, p);
        expect([...new Set(cl.sheets.map((s) => s.label))].sort()).toEqual([...new Set([`${Math.round(t * 25.4)} mm`, '12 mm', '3 mm'])].sort());
        const price = PLYWOOD_PRICE[thinSheet(p).priceKey];
        expect(price.usd).toBe(m === OAK ? 113 : m === OKOUME ? 158.65 : m === BALTIC6 ? 49 : 40); // D-79/D-80 prices: Aircraft Spruce 6 mm okoume, Peach State 6 mm Baltic
        const b = bom(parts, p);
        const ply = b.sections.find((s) => s.id === 'plywood')!.lines;
        expect(ply.find((l) => l.unitUsd === price.usd)).toBeDefined();
        expect(ply.reduce((a, l) => a + l.extUsd, 0)).toBeCloseTo(price.usd + 90 + (signsOnIt ? 0 : PLYWOOD_PRICE['baltic-3mm'].usd), 6); // + the 1/8 in sheet of the sign layers, D-113
      });
    });
  }

  it('the Baltic birch web blank (about 59.6 in) nests on the 60 x 60 sheet, two webs plus the lid and signs (D-118: the box is oak now)', () => {
    const p = withMat(BALTIC);
    const web = buildModel(p).find((x) => x.id === 'side-L-web')!;
    expect(web.stock!.l).toBeGreaterThan(59);
    expect(web.stock!.l).toBeLessThan(59.9);
    const nest = nestPlywood(buildModel(p), p);
    const s = nest.sheets.find((q) => q.label === '3 mm Baltic birch')!;
    expect(s.utilizationPct).toBeGreaterThan(35); // D-118: 37.5 % (two webs, the lid and the signs; the thin-ply box left the sheet), was above 40
    for (const q of s.placements) expect(Math.max(...q.outer.map((o) => o[0]))).toBeLessThanOrEqual(60 - nest.kerfIn + 1e-6);
  });

  it('the four materials side by side (empty mass, thin parts, web row): 6 mm Baltic (the default, D-80) 122.08 lb, white oak 120.75 lb, 6 mm okoume 119.99 lb, 3 mm Baltic 117.98 lb (D-83 removed the cushion vinyl and cover, the 2 in clamp plates added a little; D-77: +0.87 lb the pivot straps and the knee roofs; D-76: +0.96 lb the ribs)', () => {
    const rows = [BALTIC6, OAK, OKOUME, BALTIC].map((m) => {
      const p = { ...base80, thinSheetMaterial: m }; // (2026-10-24: D-96/97/98) the D-80 comparison on its own sheets (D80_SHEETS), not the bought ones
      const parts = buildModel(p);
      const thin = parts.filter((x) => x.kind === 'sheet' && x.stock && x.stock.t < 0.3 && !/^sign-/.test(x.id)).reduce((a, x) => a + x.massLb, 0);
      return { total: totalMass(parts), thin, web: runChecks(p, { includeTruck: false }).find((c) => c.id === 'side-web')!.util! };
    });
    expect(rows[0].total).toBeCloseTo(123.4, 1); // D-120: +0.93 lb, the solid oak seat back (122.51 before); // D-119: +0.48 lb (the sash locks, lock blocks and wider aft lid rail; 122.03 before); D-118: +1.88 lb, the box-jointed oak box; then (2026-12-05: D-114 the pin keepers) +0.135; // (2026-11-24: D-110 the transom down to the rail bottoms) 119.82 -> 120.44; // (2026-11-24: D-109 the 1 in bulkhead) -1.74 lb; 121.56 before. // (2026-10-24: gunwale cap strip) +0.13 lb, the two oak caps and their epoxy beds; 121.43 before. (2026-10-24: D-96/97/98) the two-block transom backers, -1.3 lb (D-97); 122.75 before; 122.68 before the build audit (the 8 sign standoff discs +0.105 lb, the motion-audit trims -0.037 lb); 122.59 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); 122.94 before the storage turn-buttons (D-89, round 3); assembly review rounds 1-2 (D-88 to D-91): +0.14 lb; D-85: +0.72 lb (the rear ribs, rings and ties, less the sign strips); 122.08 before
    expect(rows[1].total).toBeCloseTo(122.7, 1); // D-120: +0.97 lb (121.70 before); // D-119: +0.48 lb (121.26 before); D-118: +2.29 lb; then (2026-12-05: D-114 the pin keepers) +0.135; // (2026-11-24: D-110 the transom down to the rail bottoms) 118.53 -> 119.15; // (2026-11-24: D-109 the 1 in bulkhead) -1.74 lb; 120.27 before. // (2026-10-24: gunwale cap strip) +0.12 lb; 120.15 before. (2026-10-24: D-96/97/98) -1.3 lb (D-97); 121.47 before; 121.40 before the sign standoff discs; 121.28 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); 121.63 before the storage turn-buttons (D-89, round 3); 121.47 before the assembly review (D-88 to D-91); D-77: 121.09 with the old seat pads and 1.75 in plates
    expect(rows[2].total).toBeCloseTo(122.1, 1); // D-120: +0.94 lb (121.15 before); // D-119: +0.49 lb (120.67 before); D-118: +2.40 lb; then (2026-12-05: D-114 the pin keepers) +0.135; // (2026-11-24: D-110 the transom down to the rail bottoms) 117.80 -> 118.42; // (2026-11-24: D-109) -1.74 lb; 119.54 before. // (2026-10-24: gunwale cap strip) +0.13 lb; 119.41 before. (2026-10-24: D-96/97/98) -1.3 lb (D-97); 120.73 before; 120.63 before the sign standoff discs; 120.66 before D-93 (the lid 1/8 in shorter at its aft end, the rounded 5/8 in turn-buttons, the 1-1/4 in flag blocks: -0.037 lb); 120.5 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); 120.85 before the storage turn-buttons (D-89, round 3); 120.71 before the assembly review (D-88 to D-91); the 6 mm okoume (118.28 for the 4 mm before D-80)
    expect(rows[3].total).toBeCloseTo(121.4, 1); // D-120: +0.92 lb (120.5 before); // D-119: +0.49 lb (119.98 before); D-118: +3.18 lb; then (2026-12-05: D-114 the pin keepers) +0.135; // (2026-11-24: D-110 the transom down to the rail bottoms) 116.05 -> 116.66; // (2026-11-24: D-109) -1.74 lb; 117.79 before. // (2026-10-24: gunwale cap strip) +0.08 lb, the 3 mm caps; 117.71 before. (2026-10-24: D-96/97/98) -1.3 lb (D-97); 119.03 before; 118.95 before the sign standoff discs; 118.55 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); +0.014 lb: the 3/4 in thin-nylock kingpin slot keeps oak (D-88); 118.9 before the storage turn-buttons (D-89, round 3); 118.7 before the assembly review (D-88 to D-91)
    expect(rows[0].thin).toBeCloseTo(7.3, 1); // D-119: 7.40 before (the aft lid panel is 1/2 in shorter, the aft rail wider); D-118: the box walls leave the thin sheet (the webs and the lid are left); 10.40 before; 11.7 before the fixed lid strip (D-89) and the kingpin jam nut (D-88)
    expect(rows[1].thin).toBeCloseTo(6.4, 1); // D-119 (6.42 before); D-118; 8.99 before; 10.16 before the fixed lid strip (D-89) and the kingpin jam nut (D-88)
    expect(rows[2].thin).toBeCloseTo(6.0, 1); // D-119 (6.04 before); D-118; 8.50 before; 9.6 before the fixed lid strip (D-89) and the kingpin jam nut (D-88)
    expect(rows[3].thin).toBeCloseTo(4.19, 1); // D-118; 5.84 before; 6.64 before the fixed lid strip (D-89) and the kingpin jam nut (D-88)
    // D-76: the web row reads the across-grain strength (the face grain runs along the side). D-80: the 6 mm 5-ply sheets pass with room (the 4 mm okoume was 2.01 and the 3 mm Baltic is still 4.84)
    expect(rows[0].web).toBeCloseTo(0.33, 2);
    expect(rows[1].web).toBeCloseTo(0.61, 2);
    expect(rows[2].web).toBeCloseTo(0.44, 2);
    expect(rows[3].web).toBeCloseTo(4.84, 2);
  });

  it('a thick custom okoume sheet (the old panelPlyIn) still works through the okoume option, and panelPlyIn is ignored by the others', () => {
    expect(thinSheet({ ...base80, thinSheetMaterial: OKOUME, panelPlyIn: 0.354 }).thicknessIn).toBe(0.354);
    expect(thinSheet({ ...base80, panelPlyIn: 0.354 }).thicknessIn).toBe(0.236);
    expect(thinSheet({ ...defaults, panelPlyIn: 0.354 }).thicknessIn).toBe(0.197); // 2026-10-24: the bought white oak ignores it too // the Standard default is the 6 mm Baltic birch (D-80), whatever panelPlyIn says
  });
});

describe('D-71: the solid 5/8 in rod (Eric)', () => {
  const parts = buildModel(defaults);
  it('axleWallIn is 0; the axle parts are named for the rod; the cut list and the price say "5/8 solid 1045 / CDS steel rod (cut to length)"', () => {
    expect(defaults.axleWallIn).toBe(0);
    for (const id of ['axle-R', 'axle-FL', 'axle-FR']) {
      const x = parts.find((q) => q.id === id)!;
      expect(x.material).toBe('1045 / CDS steel rod');
      expect(x.sourcing!.vendor).toMatch(/5\/8" solid 1045 \/ CDS steel rod \(cut to length\)/);
      expect(x.sourcing!.vendor).toMatch(/NOT hot-rolled A36/);
      expect(x.notes).toMatch(/solid 1045 \/ CDS steel rod, cut to length \(no end plugs/);
      expect(x.notes).not.toMatch(/plug or cap the ends/);
    }
    const cl = cutList(parts, defaults);
    const axles = cl.metal.filter((r) => /^(axle-R|stub-axle)/.test(r.partNo));
    expect(axles.length).toBeGreaterThan(0);
    for (const r of axles) {
      expect(r.family).toBe('Steel rod');
      expect(r.section).toBe('5/8" solid 1045 / CDS steel rod (cut to length)');
    }
    const price = METAL_PRICE_PER_FT.find((q) => q.match.test('5/8" solid 1045 / CDS steel rod (cut to length)'))!.price;
    expect(price.basis).toBe('quoted'); // D-79: Speedy Metals 60 in piece, read in the cost-pass research (it was an estimate)
    expect(price.note).toMatch(/1045 mill cert/);
    expect(price.note).not.toMatch(/ESTIMATE/);
    const b = bom(parts, defaults);
    expect(b.sections.find((s) => s.id === 'metal')!.lines.some((l) => /solid 1045/.test(l.description) && l.basis === 'quoted')).toBe(true);
    expect(b.sections.flatMap((s) => s.lines).some((l) => /end plug/i.test(l.key))).toBe(false); // no end plugs for a solid rod
  });
  it('the verify item is the light rod check, not the tube yield; the tube item appears only with a tube', () => {
    const v = verifyChecklist(parts, defaults);
    const rod = v.find((c) => c.id === 'axle-rod')!;
    expect(rod.title).toBe('Axle rod: 5/8" 1045 or cold-drawn steel (not hot-rolled A36)');
    expect(v.some((c) => c.id === 'axle-tube')).toBe(false);
    expect(PARAM_DEFS.axleYieldPsi.status).toBe('assumed'); // D-100: buy the grade; no cert to chase
    const tubeList = verifyChecklist(buildModel({ ...defaults, ...PRE_D72 }), { ...defaults, ...PRE_D72 });
    expect(tubeList.find((c) => c.id === 'axle-tube')!.title).toMatch(/Axle tube: DOM, 5\/8" × 0\.12" \(not ERW\)/);
  });
  it('the wheel verify item measures the hub length and confirms the 5/8 in bore', () => {
    const w = verifyChecklist(parts, defaults).find((c) => c.id === 'wheel')!;
    expect(w.whatToDo).toMatch(/Measure the hub length/);
    expect(w.whatToDo).toMatch(/assumes 2-1\/4"/);
    expect(w.pass).toMatch(/Bore 5\/8"/);
  });
  it('the assembly steps say 5/8" and rod, and the groove and the proud are the params (0.595 in = 19/32, 0.03 in = 1/32)', () => {
    const steps = assemblySteps(parts, defaults);
    const text = steps.flatMap((s) => s.instructions).join(' ');
    expect(text).toMatch(/5\/8" wide × 19\/32" deep, so the 5\/8" rod stands 1\/32" proud/);
    expect(text).toMatch(/the stub stands 1\/32" above the beam face and does not touch the pad/); // D-117: the pad lies on the beam top with a relief slot over the stub
    expect(text).toMatch(/5\/8" bore on the 5\/8" rod/);
    expect(text).not.toMatch(/0\.63" bore/);
    expect(text).not.toMatch(/DOM tube/);
    expect(text).toMatch(/5\/8 solid 1045|5\/8" solid 1045/);
  });
});

describe('the numbers at the defaults (2026-10-24: the bought 5 mm white oak and 13 mm deck; the D-80 6 mm Baltic birch design beside it; the solid rod, the 3 wood-screw sizes)', () => {
  it('empty mass 124.18 lb at D-120 (123.16 lb at D-119, 122.69 lb at D-118) and the rear rib at 5 in (122.08 lb at D-84, D-80/D-83: the 6 mm Baltic sides, box and lid and the 2 in clamp plates, less the lighter EVA seat pads and lights; 121.09 lb with the 1/4 in white oak ply at D-77, +0.87 lb the pivot straps and knee roofs; D-76: +0.96 lb the side ribs; 115.95 lb at D-71)', () => {
    expect(totalMass(buildModel(defaults, { rider: 'none', cargo: false }))).toBeCloseTo(124.18, 2); // D-120: +1.02 lb, the solid white oak seat back (3.86 lb) in place of the okoume panel and its banding (123.161 before); // D-119: +0.476 lb, the two sash locks and keepers, their oak lock blocks and the wider aft lid rail, less the turn-buttons, their blocks and washers; 122.686 before. (2026-12-13: the rear rib 1/2 in forward, a little shorter under the falling sheer) 122.692 -> 122.686; D-118: +2.185 lb, the box-jointed oak box (3/8 in solid oak walls, no thin-ply box, no coaming); then (2026-12-05: D-114 the pin keepers) 120.372 -> 120.507; // (2026-11-24: D-110 the transom down to the rail bottoms) 120.079 -> 120.708; // (2026-11-24: D-109 the 1 in bulkhead) -1.746 lb; 121.825 before. (2026-11-24: D-107, D-108 the 3/8 in bulkhead and transom corners) +0.007 lb; 121.818 before. (2026-10-24: gunwale cap strip) +0.113 lb, the two oak caps (0.046 lb each) and their epoxy beds; 121.705 before. (2026-10-24: D-96/97/98) 13 mm deck, 5 mm combi-core white oak sides as bought, the two-block transom backers (D-97, -1.3 lb) and the seat-back insert pads (D-98); 122.811 before D-97
    // the D-80 design (6 mm Baltic birch, 12 mm deck: D80_SHEETS) and the materials beside it
    const m = totalMass(buildModel(base80, { rider: 'none', cargo: false }));
    expect(m).toBeCloseTo(123.44, 2); // D-120: +0.93 lb, the solid oak seat back (3.86 lb against 2.85 lb okoume and its banding); // D-119: +0.480 lb, the sash locks and the wider aft lid rail (122.027 before); (2026-12-13: the rear rib 1/2 in forward) 122.034 -> 122.027; D-118: +1.885 lb, the box-jointed oak box; then (2026-12-05: D-114 the pin keepers) 120.014 -> 120.149; // (2026-11-24: D-110 the transom down to the rail bottoms) 119.823 -> 120.437; // (2026-11-24: D-109 the 1 in bulkhead) -1.746 lb; 121.569 before. // (2026-11-24: D-107, D-108 the 3/8 in end corners) +0.007 lb; 121.562 before. (2026-10-24: gunwale cap strip) +0.132 lb, the two 6 mm wide oak caps and their epoxy beds; 121.430 before. (2026-10-24: D-96/97/98) the two-block transom backers (D-97, -1.30 lb) and the seat-back insert pads (D-98); 122.732 before; 122.754 before the 1/4 in handlebow pins and the deeper post relief groove (2026-10-24 review); 122.739 before the steering chain keepers (D-56: two 1/8 in shock cords and their two screw eyes, +0.015 lb); 122.754 before the flag blocks' 1/4 in cradle was drawn (-0.015 lb); 122.649 before the 8 sign standoff discs (+0.105 lb: 0.025 lb of oak, 0.08 lb of epoxy at 0.01 lb a glue joint); 122.686 before D-93 (-0.037 lb: the lid 1/8 in shorter at its aft end -0.020, the rounded 5/8 in turn-buttons -0.006, the 1-1/4 in flag blocks -0.010); 122.606 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); D-88 final: +0.014 lb, the kingpin slot 3/4 in tall for the thin nylock (jam) nut keeps oak; 122.592 before that; 122.942 before the storage turn-buttons (D-89, round 3); assembly review round 2: +0.148 lb (the narrower kingpin nut slot keeps more oak, the brake down-ties and snap hooks, the lid-support block, less the lighter lid hinges); round 1: -0.011 lb (the bigger kingpin nut slot and the king-beam reliefs for the plate bolt heads); 122.805 before. D-85: +0.725 lb (the rear ribs, rings and ties, the box rib moved, no sign strips); 122.080 before. Older note: // D-84: +0.32 lb (the 1/8 in grab-board strip and the oak caps, one screw and washer fewer); was 121.617; merged with the final review of the build outputs (121.639 before: 13/32 knee holes, 7/8 narrow washers and the rib-knee shift)
    const oak = totalMass(buildModel({ ...base80, thinSheetMaterial: OAK }, { rider: 'none', cargo: false }));
    expect(oak).toBeCloseTo(122.7, 1); // D-120: +0.97 lb (121.7 before); // D-119: +0.48 lb (121.26 before); D-118: +2.29 lb, the box-jointed oak box; then (2026-12-05: D-114 the pin keepers) +0.135; // (2026-11-24: D-110 the transom down to the rail bottoms) 118.53 -> 119.15; // (2026-11-24: D-109) -1.74 lb; 120.27 before. // (2026-10-24: gunwale cap strip) +0.12 lb; 120.15 before. (2026-10-24: D-96/97/98) -1.3 lb (D-97); 121.47 before; 121.40 before the sign standoff discs; 121.28 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); 121.63 before the storage turn-buttons (D-89, round 3); 121.48 before the assembly review (D-88 to D-91)
    expect(m - oak).toBeCloseTo(0.78, 1); // D-118: the box is oak in both, so the 6 mm Baltic over the 1/4 in white oak ply is only the webs and lid (1.18 before); the 6 mm Baltic over the 1/4 in white oak ply (1.33 before the build audit)
    const ok = totalMass(buildModel({ ...base80, thinSheetMaterial: OKOUME }, { rider: 'none', cargo: false }));
    expect(ok).toBeCloseTo(122.09, 2); // D-120: +0.94 lb (121.15 before); // D-119: +0.487 lb (120.663 before); (2026-12-13: the rear rib 1/2 in forward) 120.670 -> 120.663; D-118: +2.40 lb, the box-jointed oak box; then (2026-12-05: D-114 the pin keepers) 118.134 -> 118.269; // (2026-11-24: D-110 the transom down to the rail bottoms) 117.803 -> 118.418; // (2026-11-24: D-109 the 1 in bulkhead) -1.746 lb; 119.549 before. // (2026-11-24: D-107, D-108 the 3/8 in end corners) +0.007 lb; 119.542 before. // (2026-10-24: gunwale cap strip) +0.131 lb; 119.411 before. (2026-10-24: D-96/97/98) -1.30 lb (D-97); 120.712 before; 120.719 before the chain keepers (D-56); 120.734 before the flag blocks' cradle; 120.629 before the sign standoff discs; 120.663 before D-93 (-0.034 lb); 120.513 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); D-88 final: +0.014 lb (the 3/4 in thin-nylock kingpin slot keeps oak); 120.499 before; 120.849 before the storage turn-buttons (D-89, round 3); 120.701 before the assembly review (D-88 to D-91); D-80: the 6 mm okoume (Extreme); 120.712 before the assembly review's king-beam slot and reliefs (-0.011)
    const tubeOk = totalMass(buildModel({ ...base80, ...PRE_D72 }, { rider: 'none', cargo: false }));
    expect(tubeOk).toBeCloseTo(119.24, 2); // D-120: +0.94 lb (118.30 before); // D-119: +0.49 lb (117.807 before); (2026-12-13: the rear rib 1/2 in forward) 117.813 -> 117.807; D-118: +3.12 lb, the box-jointed oak box (the 4 mm okoume thin box it replaces was lighter); then (2026-12-05: D-114 the pin keepers) 114.556 -> 114.691; // (2026-11-24: D-110 the transom down to the rail bottoms) 114.016 -> 114.631; // (2026-11-24: D-109 the 1 in bulkhead) -1.744 lb; 115.760 before. // (2026-11-24: D-107 the 3/8 in bulkhead corners) +0.005 lb; 115.755 before. (2026-10-24: gunwale cap strip) +0.094 lb; 115.661 before. (2026-10-24: D-96/97/98) -1.30 lb (D-97); 116.961 before; 116.968 before the chain keepers (D-56); 116.983 before the flag blocks' cradle; 116.874 before the sign standoff discs; 116.905 before D-93 (-0.031 lb); 116.618 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); D-88 final: +0.014 lb (the 3/4 in kingpin slot); 116.604 before; 116.954 before the storage turn-buttons (D-89, round 3); 116.802 before the assembly review (D-88 to D-91); assembly review round 1: -0.011 (king-beam slot and reliefs); D-85: +0.75 lb; // the D-71 tube and the 4 mm okoume (PRE_D72)
    const rodOk4 = totalMass(buildModel({ ...base80, ...PRE_D72, axleWallIn: 0 }, { rider: 'none', cargo: false }));
    expect(rodOk4 - tubeOk).toBeCloseTo(1.88, 1); // the rod over the tube
  });
  it('riders safe 50-230 lb, green 50-200 lb (D-119: 210 before); cargo capacity 270 lb (D-120: 271 before; D-119: 272 before; D-118: was 276 on the older oak-less-box build; the same with glued knees); nothing fails', () => {
    const sw = riderSweep(defaults);
    expect(sw.safe).toEqual({ loLb: 50, hiLb: 230, openLow: true, openHigh: false }); // D-84: the honest grab-board row
    expect(sw.green).toMatchObject({ loLb: 50, hiLb: 200, openLow: true, openHigh: false }); // D-119: 200 lb, the brake-mount row goes marginal at 210 lb by a hair (259.2 against the 296 limit; it was 258.9 before the sash locks added 0.48 lb); 210 before. (2026-10-24: D-96/97/98) 210 lb on the sheets as bought (the grab board goes yellow at 220); D-83: 220 lb (230 with the 4 mm okoume) before the 2 in clamp plates added groove bearing area
    const cap = cargoCapacity(defaults);
    expect(cap.capacityLb).toBe(270); // D-120: 270 (-1 lb, the sled 1.0 lb heavier: the solid oak seat back); // D-119: 271 (-1 lb, the sled 0.48 lb heavier over the rear beam seat: the sash locks and the wider aft lid rail); D-118: 272 (-4 lb, the box-jointed oak box sits over the rear axle: the rear beam seat); then (2026-11-24: D-110 the transom down to the rail bottoms) 277 -> 276; // (2026-11-24: D-109) 277 with the 1.7 lb lighter bulkhead; 275 before. // (2026-10-24: D-96/97/98) 275 (13 mm deck, 5 mm combi-core white oak sides as bought, the lighter two-block transom backers); 276 before; 277 before the fixed lid strip (D-89) and the kingpin jam nut (D-88); 276 before the storage turn-buttons (D-89: 0.35 lb lighter); D-78 removable knees (the default): the dry knee's brake-mount row limits it
    expect(cap.comfortableLb).toBe(218); // D-119: 218 (-1 lb, the same); D-118: 219 (-4 lb, the oak box over the rear axle); then (2026-11-24: D-110 the transom down to the rail bottoms) 224 -> 223; // (2026-11-24: D-109) 224 with the lighter nose; 225 before. // (2026-10-24: D-96/97/98) the side-web row is already marginal (0.96) with an empty bed on the bought 5 mm combi-core white oak sides, so "comfortable" ignores it (a row marginal at the lightest load does not set it)
    expect(cap.limiter!.id).toBe('rear-beam-seat'); // D-110: the rear beam seat now sets it (the brake mount is within a pound)
    const glued = cargoCapacity({ ...defaults, kneeMount: KNEE_MOUNT.fixed });
    expect(glued.capacityLb).toBe(270); // D-120: 270 (-1 lb, the same); // D-119: 271 (-1 lb, the same); D-118: 272 (-4 lb, the oak box); then (2026-11-24: D-110 the transom down to the rail bottoms) 277 -> 276; // (2026-11-24: D-109) 277; 278 before. // (2026-10-24: D-96/97/98) 278 with the lighter two-block transom backers (D-97); 276 (the 13 mm deck as bought leaves 0.04 in less hanger above the rear beam seat); 286 before; 285 before the flag blocks' cradle (-0.015 lb); 286 before the sign standoff discs (+0.105 lb); 285 before D-93 (the sled 0.037 lb lighter); D-85: 285 (the 0.7 lb heavier sled); D-83: 254 before the 2 in clamp plates (the groove bearing limited it)
    expect(glued.limiter!.id).toBe('rear-beam-seat'); // was 'bearing-groove'
    const cs = runChecks(defaults, { includeTruck: false });
    expect(cs.filter((c) => c.status === 'fail')).toEqual([]);
    expect(cs.find((c) => c.id === 'axle-stress')!.util!).toBeCloseTo(0.682, 2); // D-120: 0.682 (the 1.0 lb heavier sled, solid oak seat back; 0.676 before); D-88: the rear clamp plates 1/4 in further out (0.787 before)
  });
  it('the chine-to-rail tie has NO Dominos in either spec (D-81): a thickened-epoxy bed along the whole bearing face plus a screw in every gap', () => {
    for (const p of [defaults, withMat(OKOUME), { ...defaults, weatherSpec: WEATHER_SPEC.extreme } as Params]) {
      const rail = buildModel(p).find((x) => x.id === 'rail-L')!;
      expect(rail.joints!.some((j) => j.type === 'domino' && j.to === 'side-L-chine')).toBe(false);
      const tie = rail.joints!.find((j) => j.type === 'glue' && j.to === 'side-L-chine')!;
      expect(tie.size).toMatch(/^thickened epoxy bed, full length of the .* bearing face .* screwed every 6" \(no Dominos, D-81\)/);
    }
  });
});
