/**
 * Moving and removable parts swept through their travel (D-93). The static overlap tests only see each part where it is drawn; these move the storage lid
 * through its whole swing (seat back upright and flat) with its sash-lock bodies (D-119), and check what the transport configuration keeps on. Clearances
 * are measured with `partsClearance` (tight boxes), never the bounding-box gap.
 */
import { describe, expect, it } from 'vitest';
import { defaultParams } from '../params';
import { buildModel } from './index';
import { computeLayout } from './layout';
import { partsClearance, transformPoint, worldAABB } from './bounds';
import { lidOpenAngleDeg, SASH_LOCK, storageGeometry } from './storage';
import { flatPinHoles } from './seat-stow';
import { multiply, rotationY, translation } from './mat4';
import { offForTransport, TRANSPORT_VIEW } from './removable';
import type { Mat4, Part, PartGroup } from './types';

const defaults = defaultParams();
const L = computeLayout(defaults);
const g = storageGeometry(defaults, L);
/** Running clearance a moving part must keep from everything it passes (in). */
const RUN_IN = 1 / 16;
const SOLID: PartGroup[] = ['frame', 'body', 'front-end', 'running-gear', 'seat', 'storage', 'brake', 'removable', 'lighting', 'hardware'];
const solids = (ps: Part[]) => ps.filter((x) => !x.payload && SOLID.includes(x.group));
const moved = (x: Part, m: Mat4): Part => ({ ...x, transform: multiply(m, x.transform) });
const isLid = (id: string) => /^storage-(lid|rim-|lid-batten-|sash-lock-)/.test(id); // the lock bodies ride on the aft rail (D-119)
/** The hinge pin: over the gasket gap between the lid and the fixed strip, a leaf above the lid top (D-89). */
const PIN = [(g.lidX1 + g.xh) / 2, g.zTop + 1 / 16] as const;
/** Opening the lid by `deg` about the pin: its aft end rises and swings forward. */
const lidPose = (deg: number): Mat4 => multiply(translation(PIN[0], 0, PIN[1]), multiply(rotationY((deg * Math.PI) / 180), translation(-PIN[0], 0, -PIN[1])));

/** Sweep the lid from 0.5 deg to `toDeg` and return the tightest clearance to each fixed part (the keepers stay on their blocks). */
function lidSweep(parts: Part[], toDeg: number, skip: (id: string, deg: number) => boolean) {
  const set = solids(parts);
  const lid = set.filter((x) => isLid(x.id)), fixed = set.filter((x) => !isLid(x.id) && !/^storage-hinge-/.test(x.id)); // the hinges are the pivot itself
  const worst = new Map<string, { c: number; deg: number }>();
  for (let deg = 0.5; deg <= toDeg + 1e-9; deg += 0.5) {
    const pose = lidPose(deg);
    for (const a of lid) {
      const am = moved(a, pose);
      for (const b of fixed) {
        if (skip(b.id, deg)) continue;
        const c = partsClearance(am, b);
        const k = `${a.id} x ${b.id}`;
        if (!worst.has(k) || c < worst.get(k)!.c) worst.set(k, { c, deg });
      }
    }
  }
  return worst;
}
const tight = (w: Map<string, { c: number; deg: number }>) => [...w].filter(([, v]) => v.c < RUN_IN).map(([k, v]) => `${k}: ${v.c.toFixed(3)}" at ${v.deg} deg`);

describe('storage lid swing in 3D (D-89, D-93)', () => {
  // The lid seals on its gaskets: soft bulb strips it presses when shut and leaves slowly near the hinge (the fore one is on the strip's face, a gasket's width from the pin),
  // so they are not obstacles. At the end of the swing it lies on the strip's bumpers (seat back flat) or leans on the seat back (1/8" off it, lidOpenAngleDeg).
  const shutContact = (id: string, _deg: number) => /^storage-gasket-/.test(id);
  it('the lid frame stands storageLidAftGapIn off the box\'s aft face (the transom backers and sash-lock blocks), and the aft gasket moved in with it, under the aft rail', () => {
    const parts = buildModel(defaults);
    const get = (id: string) => worldAABB(parts.find((x) => x.id === id)!);
    expect(get('storage-rim-end-aft').min[0]).toBeCloseTo(g.x0 + defaults.storageLidAftGapIn, 9);
    expect(get('storage-rim-side-L').min[0]).toBeCloseTo(g.lidX0, 9);
    for (const id of ['transom-backer-L1', 'storage-lock-block-L']) expect(get('storage-rim-end-aft').min[0] - get(id).max[0], id).toBeGreaterThanOrEqual(defaults.storageLidAftGapIn - 1e-9);
    const gk = get('storage-gasket-end-aft'), rim = get('storage-rim-end-aft'), wall = get('storage-end-aft');
    expect(gk.min[0]).toBeGreaterThanOrEqual(rim.min[0] - 1e-9); // under the aft rail
    expect(gk.max[0]).toBeLessThanOrEqual(rim.max[0] + 1e-9);
    expect(gk.max[0]).toBeLessThanOrEqual(wall.max[0] + 1e-9); // still on the oak wall top (D-118)
  });
  it('seat back upright: from shut to its rest on the back, the lid keeps 1/16" from every fixed part (the backers, the sash-lock blocks and their keepers, the flag tube and its block, the ribs and D-rings, the strip, the back)', () => {
    const open = lidOpenAngleDeg(defaults, L);
    expect(open).toBeGreaterThan(90);
    expect(tight(lidSweep(buildModel(defaults), open, shutContact))).toEqual([]);
  });
  it('seat back flat: the lid folds right over to 180 deg and keeps 1/16" from everything until it lands on the bumpers', () => {
    const w = lidSweep(buildModel(defaults, { seat: 'stowed' }), 180, (id, deg) => shutContact(id, deg) || (deg >= 178 && /^storage-bumper-/.test(id)));
    expect(tight(w)).toEqual([]);
    // and it does land on them (within a hair), not on the hinges
    const parts = solids(buildModel(defaults, { seat: 'stowed' }));
    const flat = parts.filter((x) => isLid(x.id)).map((x) => moved(x, lidPose(180)));
    const bumper = parts.find((x) => x.id === 'storage-bumper-L')!;
    expect(Math.min(...flat.map((x) => partsClearance(x, bumper)))).toBeLessThan(0.01);
  });
  it('the flag tube block stands at least 1/8" off the lid\'s swing', () => {
    const w = lidSweep(buildModel(defaults), lidOpenAngleDeg(defaults, L), () => false);
    const flag = [...w].filter(([k]) => / x flag-(block-top|tube)$/.test(k)).map(([, v]) => v.c);
    expect(flag.length).toBeGreaterThan(0);
    expect(Math.min(...flag)).toBeGreaterThanOrEqual(0.125);
  });
});

describe('lid sash locks (D-119)', () => {
  const parts = buildModel(defaults);
  const get = (id: string) => worldAABB(parts.find((x) => x.id === id)!);
  const holes = (id: string) => { const x = parts.find((q) => q.id === id)!; return x.joints!.find((j) => j.type === 'screw')!.at!.map((a) => transformPoint(x.transform, a)); };
  it.each(['L', 'R'])('lock %s: the cam body lies across the sled on the aft rail, flush with its aft face; the keeper on the block top at its front edge, the lid gap between them', (tag) => {
    const body = get(`storage-sash-lock-${tag}`), keeper = get(`storage-lock-keeper-${tag}`), block = get(`storage-lock-block-${tag}`), rail = get('storage-rim-end-aft');
    expect(body.max[1] - body.min[1]).toBeCloseTo(SASH_LOCK.len, 9); // across the sled
    expect(body.min[0]).toBeCloseTo(rail.min[0], 9);
    expect(body.max[0]).toBeLessThanOrEqual(rail.max[0] + 1e-9); // on the rail's solid oak, not the panel
    expect(body.min[2]).toBeCloseTo(rail.max[2], 9);
    expect(keeper.max[0]).toBeCloseTo(block.max[0], 9);
    expect(keeper.min[2]).toBeCloseTo(block.max[2], 9);
    expect(block.max[2]).toBeCloseTo(rail.max[2], 9); // the block top is level with the lid top
    expect(body.min[0] - keeper.max[0]).toBeCloseTo(defaults.storageLidAftGapIn, 9);
    expect((body.min[1] + body.max[1]) / 2).toBeCloseTo((keeper.min[1] + keeper.max[1]) / 2, 9);
    // the screws: two a part, the lock's spacing, each over its own oak (body into the rail, keeper into the block)
    for (const [id, under] of [[`storage-sash-lock-${tag}`, rail], [`storage-lock-keeper-${tag}`, block]] as const) {
      const h = holes(id);
      expect(h.length, id).toBe(2);
      expect(Math.abs(h[0][1] - h[1][1]), id).toBeCloseTo(SASH_LOCK.holes, 9);
      for (const q of h) {
        expect(q[0], id).toBeGreaterThan(under.min[0]);
        expect(q[0], id).toBeLessThan(under.max[0]);
        expect(q[1], id).toBeGreaterThan(under.min[1]);
        expect(q[1], id).toBeLessThan(under.max[1]);
      }
    }
  });
  it('the keepers clear the lid frame and the transom by the lid gap; the turn-buttons are gone', () => {
    for (const tag of ['L', 'R']) {
      expect(get(`storage-lock-keeper-${tag}`).min[0], tag).toBeGreaterThanOrEqual(get('transom-rear').max[0] - 1e-9);
      expect(get('storage-rim-end-aft').min[0] - get(`storage-lock-block-${tag}`).max[0], tag).toBeCloseTo(defaults.storageLidAftGapIn, 9);
    }
    expect(parts.filter((x) => /turn-(button|block)/.test(x.id))).toEqual([]);
  });
});

describe('transport configuration keeps the seat-back latch pins (D-93)', () => {
  it('the pins are quick-release (removable) but stay in for the truck, through the flat back into the deck; the transport mass counts them', () => {
    const t = buildModel(defaults, TRANSPORT_VIEW);
    const holes = flatPinHoles(defaults, L);
    for (const tag of ['L', 'R'] as const) {
      const pin = t.find((x) => x.id === `seat-pin-${tag}`);
      expect(pin, tag).toBeDefined();
      expect(pin!.removable).toBe(true);
      expect(offForTransport(pin!)).toBe(false);
      const b = worldAABB(pin!), h = holes.find((q) => q.tag === tag)!;
      expect((b.min[0] + b.max[0]) / 2).toBeCloseTo(h.center[0], 6);
      expect(b.min[2]).toBeLessThan(L.deckTop); // down into the deck
    }
    // everything else that is removable is off
    expect(t.some((x) => x.removable && offForTransport(x))).toBe(false);
    expect(t.some((x) => x.id === 'seat-back-pad')).toBe(false);
  });
});
