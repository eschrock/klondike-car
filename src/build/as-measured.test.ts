import { describe, expect, it } from 'vitest';
import { buildModel } from '../model';
import { defaultParams } from '../params';
import { bowAsMeasuredFiles } from './as-measured';
import { brakeGeometry, flapOutline } from '../model/brake-layout';
import { computeLayout } from '../model/layout';
import { BuildData } from './package';
import { analyzeShaperPart, shaperFiles } from './shaper-svg';
import { distToPoly } from './svg-util';

describe('D-106: the as-measured bow bulkhead is an extra file; the design stays the default', () => {
  const p = defaultParams();
  it('the default is the design bulkhead, and the Shaper and Laser lists add the as-measured file and its template', () => {
    expect(p.bowAsMeasured).toBe(0);
    const d = new BuildData(buildModel(p), p);
    const design = d.shaper.find((f) => f.fileName === 'bow-bulkhead.svg')!;
    expect(design.alternate).toBeUndefined();
    expect(design.features.some((f) => /Domino/.test(f.label))).toBe(false); // the design's Dominos are marked through the template, not in the file
    const alt = d.shaper.find((f) => f.fileName === 'bow-bulkhead-as-measured.svg')!;
    expect(alt.alternate).toMatch(/as measured/);
    const doms = alt.features.filter((f) => /Domino mortise/.test(f.label));
    expect(doms.length).toBe(2);
    for (const m of doms) { expect(m.bit).toBe('1/4 in'); expect(m.label).toMatch(/one plunge of the 1\/4" bit/); }
    expect(alt.features.find((f) => /side-L-web/.test(f.label))!.label).toMatch(/0\.288 wide/);
    expect(d.shaper.filter((f) => f.alternate).length).toBe(4); // the bulkhead, the transom (D-108) and the two as-built brake flaps (D-115)
    expect(d.laser.find((f) => f.id === 'end-templates')).toBeDefined();
    const tpl = d.laser.find((f) => f.id === 'bulkhead-template-as-measured')!;
    expect(tpl.pieces.length).toBe(1);
    expect(d.files.some((f) => f.name === 'shaper/bow-bulkhead-as-measured.svg')).toBe(true);
    expect(d.files.some((f) => f.name === 'laser/bulkhead-template-as-measured.svg')).toBe(true);
  });
  it('the design files do not change with the measurements', () => {
    const zero = { ...p, bowWebGapIn: 0, bowWebEndThickIn: 0, bowDominoTopIn: 0, bowDominoBottomIn: 0 };
    const a = shaperFiles(buildModel(p), p).find((f) => f.fileName === 'bow-bulkhead.svg')!;
    const b = shaperFiles(buildModel(zero), zero).find((f) => f.fileName === 'bow-bulkhead.svg')!;
    expect(a.features.map((f) => f.label)).toEqual(b.features.map((f) => f.label));
  });
  it('D-111: the as-measured ends are cut to the measured outside widths plus the sanding allowance, centered on the measured webs, with at least 5/32 in of oak beside every slot', () => {
    for (const [id, q, w] of [['bow-bulkhead', { ...p, bowAsMeasured: 1 }, p.bowOutsideWidthIn], ['transom-rear', { ...p, rearAsMeasured: 1 }, p.rearOutsideWidthIn]] as const) {
      const parts = buildModel(q);
      const d = analyzeShaperPart(parts.find((x) => x.id === id)!, parts, q)!;
      expect(d.f.widthIn, id).toBeCloseTo(w + p.asMeasuredWidthOverIn, 6);
      for (const it of d.items) if (it.k === 'pocket') expect(Math.min(...it.loop.map((pt) => distToPoly(pt, d.f.outer))), `${id} ${it.label}`).toBeGreaterThanOrEqual(5 / 32);
    }
    expect(p.bowWebNotchIn).toBe(0.375);
  });
  it('no extra file for an end that is not measured, or already as measured in the model', () => {
    const names = (q: typeof p) => bowAsMeasuredFiles(q).shaper.map((f) => f.fileName).filter((n) => !n.startsWith('brake-'));
    expect(names({ ...p, bowWebGapIn: 0 })).toEqual(['transom-rear-as-measured.svg']);
    expect(names({ ...p, bowAsMeasured: 1 })).toEqual(['transom-rear-as-measured.svg']);
    expect(names({ ...p, rearWebGapIn: 0 })).toEqual(['bow-bulkhead-as-measured.svg']);
    expect(names({ ...p, rearAsMeasured: 1, bowAsMeasured: 1 })).toEqual([]);
  });
  it('D-108, D-110: the as-measured transom is the 5/8" panel, down to the rail bottoms like the design, with the rail Domino mortises in its file and its own template', () => {
    const d = new BuildData(buildModel(p), p);
    const design = d.shaper.find((f) => f.fileName === 'transom-rear.svg')!;
    expect(design.features.some((f) => /Domino/.test(f.label))).toBe(false);
    const alt = d.shaper.find((f) => f.fileName === 'transom-rear-as-measured.svg')!;
    expect(alt.alternate).toMatch(/rear transom/);
    expect(alt.heightIn).toBeCloseTo(design.heightIn, 6); // both reach the rail bottoms (D-110)
    const doms = alt.features.filter((f) => /Domino mortise/.test(f.label));
    expect(doms.length).toBe(2);
    for (const m of doms) { expect(m.depthIn).toBeCloseTo(p.rearDominoDepthIn, 4); expect(m.bit).toBe('1/4 in'); }
    expect(alt.features.find((f) => /side-L-web/.test(f.label))!.label).toMatch(/0\.288 wide/);
    expect(alt.heightIn).toBeLessThan(18.5); // the short side fits the laser bed for the template
    const tpl = d.laser.find((f) => f.id === 'transom-template-as-measured')!;
    expect(tpl.pieces.length).toBe(1);
  });
});

describe('D-115: the brake fitted to the wheels and the knees as built is an extra set of files', () => {
  const p = defaultParams();
  it('as built, the knee reaches 4 in, the pocket ends at its outboard edge and the flap centers on the measured tire, its tongue shifted to the pocket', () => {
    const q = { ...p, brakeAsMeasured: 1 };
    const g = brakeGeometry(q, computeLayout(q));
    expect(g.ok).toBe(true);
    expect(g.knee.yOut - g.y.face).toBeCloseTo(q.brakeKneeAcrossIn, 9);
    expect(g.pivot.ySlot[1]).toBeCloseTo(g.knee.yOut, 9);
    expect((g.y.flap[0] + g.y.flap[1]) / 2 - g.y.face).toBeCloseTo(q.brakeWheelFromFaceIn, 9);
    expect((g.y.tongue[0] + g.y.tongue[1]) / 2 - g.y.face).toBeCloseTo(3.3125, 9);
    expect(g.plan.tongueOff).toBeCloseTo(-0.1875, 9);
    // the outline's tongue sits inboard on each side's flap (left: local -y; right: local +y)
    for (const sgn of [1, -1] as const) {
      const o = flapOutline(g, sgn);
      const nose = Math.max(...o.map((pt) => pt[0]));
      const ys = o.filter((pt) => pt[0] > nose - 0.3).map((pt) => pt[1]);
      expect(sgn * (Math.max(...ys) + Math.min(...ys)) / 2).toBeCloseTo(-0.1875, 6);
    }
    const d = brakeGeometry(p, computeLayout(p));
    expect(d.plan.tongueOff).toBe(0);
  });
  it('the Laser and Shaper lists add the as-built knee templates (outline and the two-sided pocket strip), the flap template and both flaps', () => {
    const r = bowAsMeasuredFiles(p);
    expect(r.shaper.map((f) => f.fileName).filter((n) => n.startsWith('brake-'))).toEqual(['brake-flap-L-as-built.svg', 'brake-flap-R-as-built.svg']);
    const knee = r.laser.find((f) => f.id === 'brake-knee-template-as-built')!;
    expect(knee.pieces.length).toBe(2);
    expect(r.laser.some((f) => f.id === 'brake-flap-template-as-built')).toBe(true);
    expect(bowAsMeasuredFiles({ ...p, brakeAsMeasured: 1 }).laser.some((f) => /brake/.test(f.id))).toBe(false);
  });
});
