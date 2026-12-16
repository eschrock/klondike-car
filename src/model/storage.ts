/**
 * Storage box (D-19, D-41, D-118): four solid oak walls box-jointed at the corners, bedded and filleted to the deck, which is the
 * floor (the box has its own ply floor only when it is raised clear of the deck); the gasket seals on the oak wall tops;
 * a hinged, gasketed lid
 * (oak frame capturing a ply panel, oak battens) behind a fixed oak strip across the fore end of the box top: two butt hinges lie on top of the
 * joint between the strip and the lid (D-89), so the lid opens up and aft, past upright, and rests on the upright seat back; two sash locks
 * (body on the lid, keeper on a block on the transom, D-119) hold it shut; two drains. (The lash points are on the side ribs, D-76: side-ribs.ts.)
 * Built from real panels so the cut list and mass are honest (critic M3); the interior volume is set in layout.ts.
 *
 * Also holds the 10 Essentials kit list (D-19) and a simple packing check against the interior.
 */
import { KNEE_MOUNT, STORAGE_LOCATION, WEATHER_SPEC, thinSheet, type Params } from '../params';
import { localPoint, pickWoodScrew, SCREW_DIA_IN, screwText } from './rear-mount';
import { STEP, box, cylinder, frac16 as frac, frac64, span, SIDES, type Ctx, stainless } from './build-utils';
import { localBounds, worldAABB } from './bounds';
import { type Layout } from './layout';
import { seatBackSupport } from './seat';
import { profilePart } from './profile';
import type { Joint, Part, Vec3 } from './types';

// ── Hardware and detail dimensions (estimates, D-41) ──
/** D-89 (round 2): a 2-1/2" x 1-1/2" (open) butt hinge, 3/4" leaves, so the lid leaf fits the 3/4" lid frame face; lighter than the old 2-3/4" one. */
const HINGE_MASS_LB = 0.1;
const DRAIN_MASS_LB = 0.03;
const GASKET_LB_PER_IN = 0.002;
/** The 3/8" epoxy fillet in every inside corner of the box (flat things stowed in it ride on it, not in the corner). */
export const BOX_FILLET_IN = 0.375;
/** D-118: the box-joint slots are cut this much deeper than the wall is thick, so the fingers stand proud and are sanded flush; each wall is cut this much longer at each end to match. */
export const FINGER_PROUD_IN = 1 / 32;
/**
 * D-119 (Eric, 2026-12-16): the lid's two sash locks, as bought (a window sash fastener: a cam body and its keeper, side by side, both 66 mm long), from the maker's drawing: VERIFY on
 * the real lock. `len` across the sled, `bodyW` and `keeperW` fore-aft, `holes` the screw spacing (both pieces), `bodyH` and `keeperH` above the face they sit on (estimates), `plate` the
 * tab thickness the screws pass, and the masses (estimates: zinc die-cast).
 */
export const SASH_LOCK = { len: 66 / 25.4, bodyW: 23.5 / 25.4, keeperW: 16 / 25.4, holes: 49 / 25.4, bodyH: 0.5, keeperH: 0.375, plate: 0.0625, bodyLb: 0.09, keeperLb: 0.03 } as const;
/** The keeper's oak block on the transom: as tall as before (1-1/2 in), and the keeper's length plus 1/16 in each end across the sled, rounded up to 1/8 in. */
const LOCK_BLOCK_H_IN = 1.5;
const LOCK_BLOCK_W_IN = Math.ceil((SASH_LOCK.len + 0.125) * 8 - 1e-9) / 8;
const BATTEN_X_IN = 1;
/** D-89: the fixed strip's top thickness over its underside groove (between the hinge leg and the fore leg), and the hinge pin's height above the lid top (the leaves lie flat on top). */
const STRIP_TOP_IN = 0.375;
const HINGE_PIN_ABOVE_IN = 1 / 16;
/** The lid swing check keeps this clear of the upright seat back (D-89). */
export const LID_SWING_CLEAR_IN = 0.125;
/** A butt hinge leaf (the model's 316 hinges). */
const LEAF_IN = 1 / 16;
/** D-89: a stick-on rubber bumper on the strip top, as tall as the two hinge leaves stacked when the hinge folds shut, so the lid folded right over (seat back flat) lies on it and the strip, not on the hinges. */
const BUMPER_DIA_IN = 0.5;
const BUMPER_H_IN = 2 * LEAF_IN;
const BUMPER_SET_IN = 0.5;
const BUMPER_MASS_LB = 0.002;
const HINGE_W_IN = 2.5;
const HINGE_H_IN = 1.5;

export interface StorageGeometry {
  x0: number;
  x1: number;
  hw: number;
  zBot: number;
  zTop: number;
  /** Top of the oak walls (the gasket sits on it). */
  zWallTop: number;
  /** D-118: the solid oak wall thickness. */
  wt: number;
  /** D-118: the box joints at the corners: `n` fingers and slots in all, `w` wide each, counted from the deck; `top` is the top one (= `w` when the wall height is a whole number of fingers). */
  fingers: { n: number; w: number; top: number };
  /** True when the box stands on the deck and the deck is its floor (no separate floor panel). */
  deckFloor: boolean;
  /** The thin plywood lid panel (and the raised box's floor). */
  pl: number;
  rimW: number;
  /** D-119: the lid frame's aft rail is wider (fore-aft) than the other three, under the sash lock bodies. */
  rimAftW: number;
  rimT: number;
  gasket: number;
  /** Interior floor and lid-underside heights. */
  floorZ: number;
  lidUnderZ: number;
  /** D-89: the fixed strip across the fore end of the box top runs from `xh` (its aft face, the hinge side) to x1; the lid runs from `lidX0` (`storageLidAftGapIn` ahead of the box's aft face x0) to `lidX1`, a gasket's width aft of the strip. */
  xh: number;
  lidX0: number;
  lidX1: number;
}

export function storageGeometry(p: Params, L: Layout): StorageGeometry {
  const st = L.storage;
  const sup = seatBackSupport(p, L);
  const pl = thinSheet(p).thicknessIn;
  const rimW = p.storageLidRimWidthIn;
  // D-89, D-72: the lid frame is at least 11/16 in deep (panel + rim), so the #8 x 5/8 lid-hinge screw driven down through a 1/16 in leaf stops 1/16 in short of its underside (the 3 mm panel option).
  const rimT = Math.max(p.storageLidRimThickIn, 11 / 16 - pl);
  const gasket = p.storageGasketIn;
  const zTop = sup.boxZTop;
  const wt = p.storageWallThickIn;
  const zWallTop = zTop - pl - rimT - gasket;
  // The box stands on the deck (rear and under-seat): the epoxy-sealed deck is the floor (round 2: the redundant floor panel is gone).
  const deckFloor = Math.abs(st.zBot - L.deckTop) < 0.01;
  const x0 = st.x0, x1 = Math.max(st.x0 + 0.5, sup.boxX1);
  // D-89: the strip is at least its hinge leg plus its fore leg wide, and leaves at least 4 in of lid.
  const strip = Math.max(rimW + wt + 0.25, Math.min(p.storageLidStripIn, x1 - x0 - 4));
  const xh = x1 - strip;
  // D-118: layout.ts rounds the wall height up to whole fingers; a height set some other way (the seat-back minimum) leaves a part finger at the top.
  const fw = Math.max(0.0625, p.storageBoxJointFingerIn), wallH = zWallTop - st.zBot;
  const n = Math.max(1, Math.ceil(wallH / fw - 1e-6));
  return {
    x0, x1, hw: st.hw, zBot: st.zBot, zTop,
    zWallTop, wt, fingers: { n, w: fw, top: wallH - (n - 1) * fw }, deckFloor,
    pl, rimW, rimAftW: Math.max(rimW, p.storageLidAftRailWidthIn), rimT, gasket, floorZ: deckFloor ? st.zBot : st.zBot + pl, lidUnderZ: zTop - pl,
    xh, lidX0: x0 + p.storageLidAftGapIn, lidX1: xh - gasket, // D-89, D-93: the lid stops short of the box's aft face
  };
}

/** Shortest distance between two closed polygons in the side view (0 when they cross). */
function polyGap(a: Array<[number, number]>, b: Array<[number, number]>): number {
  const segD = (p: [number, number], q: [number, number], r: [number, number]): number => {
    const dx = r[0] - q[0], dz = r[1] - q[1], l2 = dx * dx + dz * dz;
    const t = l2 > 0 ? Math.max(0, Math.min(1, ((p[0] - q[0]) * dx + (p[1] - q[1]) * dz) / l2)) : 0;
    return Math.hypot(p[0] - q[0] - t * dx, p[1] - q[1] - t * dz);
  };
  const inside = (p: [number, number], poly: Array<[number, number]>): boolean => {
    let c = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const [xi, zi] = poly[i], [xj, zj] = poly[j];
      if ((zi > p[1]) !== (zj > p[1]) && p[0] < ((xj - xi) * (p[1] - zi)) / (zj - zi) + xi) c = !c;
    }
    return c;
  };
  if (a.some((q) => inside(q, b)) || b.some((q) => inside(q, a))) return 0;
  let m = Infinity;
  for (const [P, Q] of [[a, b], [b, a]] as const) for (const q of P) for (let i = 0; i < Q.length; i++) m = Math.min(m, segD(q, Q[i], Q[(i + 1) % Q.length]));
  return m;
}

/**
 * D-89: how far the lid opens (degrees from shut) about its hinge pin before it comes within `LID_SWING_CLEAR_IN` of the upright seat back (side view, the panel's
 * section). 180 when no seat back stands over the box (an under-seat box). Past 90 the lid leans on the back.
 */
export function lidOpenAngleDeg(p: Params, L: Layout): number {
  const g = storageGeometry(p, L);
  const sup = seatBackSupport(p, L);
  if (!sup.rear) return 180;
  const s = L.seat;
  const at = (a: number, b: number): [number, number] => [s.Pr[0] + s.col0[0] * a + s.col2[0] * b, s.Pr[2] + s.col0[2] * a + s.col2[2] * b];
  const panel = [at(0, 0), at(sup.t, 0), at(sup.t, sup.H), at(0, sup.H)];
  const pin: [number, number] = [(g.lidX1 + g.xh) / 2, g.zTop + HINGE_PIN_ABOVE_IN];
  const zLidBot = g.zTop - g.pl - g.rimT;
  const lid: Array<[number, number]> = [[g.lidX0, zLidBot], [g.lidX1, zLidBot], [g.lidX1, g.zTop], [g.lidX0, g.zTop]];
  // D-119: the sash lock body stands on the lid top at its aft end, so it is what meets the upright seat back first.
  const lock: Array<[number, number]> = [[g.lidX0, g.zTop], [g.lidX0 + SASH_LOCK.bodyW, g.zTop], [g.lidX0 + SASH_LOCK.bodyW, g.zTop + SASH_LOCK.bodyH], [g.lidX0, g.zTop + SASH_LOCK.bodyH]];
  for (let d = 0; d <= 180; d += 0.25) {
    const th = (d * Math.PI) / 180, c = Math.cos(th), sn = Math.sin(th);
    const turn = (poly: Array<[number, number]>) => poly.map(([x, z]): [number, number] => { const dx = x - pin[0], dz = z - pin[1]; return [pin[0] + dx * c + dz * sn, pin[1] - dx * sn + dz * c]; });
    if (Math.min(polyGap(turn(lid), panel), polyGap(turn(lock), panel)) < LID_SWING_CLEAR_IN) return Math.max(0, d - 0.25);
  }
  return 180;
}

/** D-83: where the two storage drain holes go (model frame): the aft corners, through the deck (the box floor) or the box's own floor panel. */
export function storageDrainSites(p: Params, L: Layout): { tag: string; x: number; y: number; z: number; hostId: string }[] {
  const g = storageGeometry(p, L);
  return SIDES.map(({ s, tag }) => ({ tag, x: g.x0 + g.wt + 1.5, y: s * (g.hw - g.wt - 1.2), z: g.floorZ, hostId: g.deckFloor ? 'deck' : 'storage-bottom' }));
}

/** D-83 (Standard): the box drains are drilled holes with an epoxy-lined bore; the hole joint is recorded on the deck (the box floor) or the box's own floor panel. Call after the parts are built. */
export function addStorageDrainHoles(ctx: Ctx, parts: Part[]): void {
  const { p, L } = ctx;
  if (p.weatherSpec === WEATHER_SPEC.extreme) return; // the nipples carry their own joints
  for (const site of storageDrainSites(p, L)) {
    const host = parts.find((q) => q.id === site.hostId);
    if (!host || !parts.some((q) => q.id === `storage-side-${site.tag}`)) continue; // no box (the side panel is absent): no drain
    (host.joints ??= []).push({ // a hole in this part alone, so `to` is the part itself (no mating part)
      type: 'hole', to: host.id, count: 1, diaIn: p.storageDrainDiaIn, at: [localPoint(host.transform, [site.x, site.y, site.z])],
      size: `${frac(p.storageDrainDiaIn)}" drain hole through ${site.hostId === 'deck' ? 'the deck (the box floor)' : 'the box floor panel'} at the aft ${site.tag === 'L' ? 'left' : 'right'} corner of the box; the bore is sealed with epoxy`,
      note: 'D-83: on the deck it is cut with the deck (its Shaper file), never drilled again; a box floor panel is drilled. Seal the bore with epoxy from below while the hull is inverted (before the box goes on), and fair the floor to fall about 1/8" toward each drain with epoxy thickened with fumed silica or wood flour. The Extreme spec fits a stainless nipple here instead.',
    });
  }
}

// ── The 10 Essentials patrol kit (D-19): dimensions in inches, flat orientation first ──
export interface KitItem {
  name: string;
  qty: number;
  /** Rigid or filled items: bounding dimensions [l, w, h] of one unit. */
  dims?: [number, number, number];
  /** Soft goods (packed into the voids at the compressed volume): uncompressed volume of the whole line, in³. */
  softVolIn3?: number;
  /** Which of the 10 Essentials it serves. */
  essential: string;
}

/** Soft goods compress to this fraction of their listed volume in stuff sacks; the voids between rigid items are this usable. */
export const SOFT_COMPRESSION = 0.8;
export const VOID_USABLE = 0.9;

export const ESSENTIALS: readonly KitItem[] = [
  { name: 'First-aid kit', qty: 1, dims: [8, 6, 3], essential: 'First aid' },
  { name: '2 L water reservoir, filled', qty: 2, dims: [12, 6, 2.5], essential: 'Water' },
  { name: 'Map, compass and fire kit', qty: 1, dims: [6, 5, 2], essential: 'Navigation, fire' },
  { name: 'Flashlight / headlamp', qty: 3, dims: [6, 2, 1.7], essential: 'Illumination' },
  { name: 'Trail food', qty: 1, dims: [10, 6, 3], essential: 'Extra food' },
  { name: 'Rain shell (stuffed)', qty: 6, softVolIn3: 400, essential: 'Rain gear' },
  { name: 'Spare layers', qty: 1, softVolIn3: 600, essential: 'Extra clothing, insulation' },
];

/**
 * Loose gear that also rides in the box (3c-5, D-65), from the real part bounding boxes (the lamps and their clips are boxy; a wedge chock's bounding box over-covers it, which is conservative; `tools` is the D-78 tool pouch, present only with removable knees):
 * the front headlight and its printed clip and the rear tail light and its clip (they come off to lift the ends, and ride in the box in cargo mode), and the wheel chocks (2 when the design has 2;
 * both modes). `flaps` is an OPTION, not part of the default stow (D-65): the two removed brake flaps, each with its shoe block, pad, pivot block and foot tread still on (what lifts off as
 * one piece when the pin is pulled), as one bounding box each.
 */
export function boxGear(parts: Part[], p?: Pick<Params, 'kneeMount' | 'toolPouchLengthIn' | 'toolPouchWidthIn' | 'toolPouchHeightIn'>): { lamp: KitItem[]; chocks: KitItem[]; flaps: KitItem[]; tools: KitItem[] } {
  const dimsOf = (x: Part): [number, number, number] => {
    const b = localBounds(x.geometry);
    return [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
  };
  const one = (id: string, name: string, essential: string): KitItem[] => {
    const x = parts.find((q) => q.id === id);
    return x ? [{ name, qty: 1, dims: dimsOf(x), essential }] : [];
  };
  const chock = parts.filter((q) => /^brake-chock-[LR]$/.test(q.id));
  const chocks: KitItem[] = chock.length ? [{ name: 'Wheel chock', qty: chock.length, dims: dimsOf(chock[0]), essential: 'Parking' }] : [];
  // The flap assembly laid flat: its length and width from the Shaper-cut board, its height the board plus the taller of the shoe block with its pad (under the middle) and the pivot block (on the tongue).
  const part = (id: string) => parts.find((q) => q.id === id);
  const fl = part('brake-flap-L'), sh = part('brake-shoe-L'), pd = part('brake-pad-L'), pb = part('brake-pivot-block-L');
  let flaps: KitItem[] = [];
  if (fl && sh && pd && pb) {
    const lb = localBounds(fl.geometry), bb = localBounds(pb.geometry);
    const under = worldAABB([sh, pd]);
    const h = (lb.max[2] - lb.min[2]) + Math.max(under.max[2] - under.min[2], bb.max[2] - bb.min[2]);
    flaps = [{ name: 'Brake flap with shoe block and pad', qty: parts.filter((q) => /^brake-flap-[LR]$/.test(q.id)).length, dims: [lb.max[0] - lb.min[0], lb.max[1] - lb.min[1], h], essential: 'Parking' }];
  }
  return {
    lamp: [
      ...one('front-light', 'Front LED headlight', 'Lighting'), ...one('lamp-clip', 'Lamp clip', 'Lighting'),
      ...one('rear-light', 'Rear LED tail light', 'Lighting'), ...one('rear-lamp-clip', 'Rear lamp clip', 'Lighting'),
    ],
    chocks, flaps, tools: toolPouch(p),
  };
}

/**
 * D-78: with removable knees the box carries (in CARGO mode only; the seat-stow row packs it) the tool pouch (a 3/8" drive ratchet, a 9/16" socket and a 9/16" combination wrench) as one rigid item. It is a TOOL, not sled mass
 * (like the Essentials), so it has no part and no weight in the model. Empty with the default fixed knees.
 */
export function toolPouch(p?: Pick<Params, 'kneeMount' | 'toolPouchLengthIn' | 'toolPouchWidthIn' | 'toolPouchHeightIn'>): KitItem[] {
  if (!p || p.kneeMount !== KNEE_MOUNT.removable) return [];
  return [{ name: 'Tool pouch (ratchet, socket, wrench)', qty: 1, dims: [p.toolPouchLengthIn, p.toolPouchWidthIn, p.toolPouchHeightIn], essential: 'Tools' }];
}

export interface Interior {
  /** Base cuboid under the wall tops (fore-aft × across × height). */
  lx: number;
  w: number;
  h: number;
  /** Extra volume in the lid zone, inside the frame lip. */
  capIn3: number;
  totalIn3: number;
}

/** Interior of a box from its geometry (pure, so the tests can hand-calculate it from literal dimensions). */
export function interiorOf(g: StorageGeometry): Interior {
  const lx = Math.max(0.5, g.x1 - g.x0 - 2 * g.wt);
  const w = Math.max(0.5, 2 * g.hw - 2 * g.wt);
  // Base cuboid up to the wall tops (D-118: no coaming); the lid zone is narrowed by the frame lip past the wall.
  const h = Math.max(0.5, g.zWallTop - g.floorZ);
  const lip = Math.max(0, g.rimW - g.wt);
  const capIn3 = Math.max(0, g.lidX1 - g.lidX0 - g.rimW - g.rimAftW) * Math.max(0, w - 2 * lip) * (g.rimT + g.gasket); // D-89: the lid zone runs inside the lid frame, from its aft end (set in by storageLidAftGapIn) to its fore end (the fixed strip's groove is not counted)
  return { lx, w, h, capIn3, totalIn3: lx * w * h + capIn3 };
}

export function storageInterior(p: Params, L: Layout): Interior {
  return interiorOf(storageGeometry(p, L));
}

export interface Placement { name: string; x: number; y: number; z: number; dx: number; dy: number; dz: number }
export interface PackResult {
  fits: boolean;
  rigidPlaced: number;
  rigidTotal: number;
  rigidIn3: number;
  softIn3: number;
  softCompressedIn3: number;
  interior: Interior;
  /** (rigid volume + soft goods compressed ÷ usable void fraction) ÷ interior volume; ≤ 1 fits. */
  fill: number;
  placements: Placement[];
  unplaced: string[];
}

/**
 * Pack the rigid items in levels (tallest first), each level shelf-packed in rows across the box, then check the soft goods against
 * the remaining void volume. Conservative: item bounding boxes, flat orientation (smallest side up), 90° turns in the plan.
 */
export function packEssentials(interior: Interior, kit: readonly KitItem[] = ESSENTIALS): PackResult {
  interface Unit { name: string; l: number; w: number; h: number }
  const units: Unit[] = [];
  let soft = 0;
  for (const it of kit) {
    if (it.dims) {
      const s = [...it.dims].sort((a, b) => a - b);
      for (let i = 0; i < it.qty; i++) units.push({ name: it.name, h: s[0], w: s[1], l: s[2] });
    } else soft += it.softVolIn3 ?? 0;
  }
  units.sort((a, b) => b.h - a.h || b.l * b.w - a.l * a.w);
  interface Row { y: number; used: number; depth: number }
  interface Level { z: number; h: number; xUsed: number; rows: Row[] }
  const levels: Level[] = [];
  const placements: Placement[] = [];
  const unplaced: string[] = [];
  const placeIn = (lv: Level, u: Unit): Placement | null => {
    for (const [a, b] of [[u.w, u.l], [u.l, u.w]] as const) {
      // a along x (fore-aft), b along y (across)
      for (const r of lv.rows) if (a <= r.depth + 1e-9 && r.used + b <= interior.w + 1e-9) {
        const pl = { name: u.name, x: r.y, y: r.used, z: lv.z, dx: a, dy: b, dz: u.h };
        r.used += b;
        return pl;
      }
    }
    for (const [a, b] of [[u.w, u.l], [u.l, u.w]] as const) {
      if (lv.xUsed + a <= interior.lx + 1e-9 && b <= interior.w + 1e-9) {
        const r: Row = { y: lv.xUsed, used: b, depth: a };
        lv.rows.push(r);
        lv.xUsed += a;
        return { name: u.name, x: r.y, y: 0, z: lv.z, dx: a, dy: b, dz: u.h };
      }
    }
    return null;
  };
  for (const u of units) {
    let pl: Placement | null = null;
    for (const lv of levels) if (u.h <= lv.h + 1e-9 && (pl = placeIn(lv, u))) break;
    if (!pl) {
      const z = levels.reduce((m, lv) => m + lv.h, 0);
      if (z + u.h <= interior.h + 1e-9) {
        const lv: Level = { z, h: u.h, xUsed: 0, rows: [] };
        levels.push(lv);
        pl = placeIn(lv, u);
      }
    }
    if (pl) placements.push(pl); else unplaced.push(u.name);
  }
  const rigidIn3 = units.reduce((m, u) => m + u.l * u.w * u.h, 0);
  const softCompressedIn3 = soft * SOFT_COMPRESSION;
  const fill = (rigidIn3 + softCompressedIn3 / VOID_USABLE) / interior.totalIn3;
  return {
    fits: unplaced.length === 0 && fill <= 1,
    rigidPlaced: placements.length, rigidTotal: units.length, rigidIn3, softIn3: soft, softCompressedIn3, interior, fill, placements, unplaced,
  };
}

export function buildStorage(ctx: Ctx): Part[] {
  const { p, L } = ctx;
  const g = storageGeometry(p, L);
  const { x0, x1, hw, pl, wt, rimW, rimAftW, rimT, zBot, zTop, zWallTop, xh, lidX0, lidX1 } = g;
  const sup = seatBackSupport(p, L);
  const common = { group: 'storage', step: STEP.seatStorage } as const;
  const parts: Part[] = [];
  const yIn = hw - wt; // the inside face of the side walls
  // D-118: box joints at the four corners. Every wall is cut to the box's OUTSIDE length and the fingers interleave; the model draws the sides full length and the ends
  // between them (so no two parts overlap), and lists each end at its full cut length.
  const fg = g.fingers, wallH = zWallTop - zBot;
  const fingerText = (sideWall: boolean) => {
    const nOwn = sideWall ? Math.ceil(fg.n / 2) : Math.floor(fg.n / 2);
    const part = fg.top < fg.w - 1e-6 ? ` (the top one ${frac(fg.top)}" tall)` : '';
    return `${nOwn} fingers ${frac(fg.w)}" wide and ${frac(wt)}" long (the wall's thickness) at each end, ${sideWall ? 'the bottom one a finger' : 'the bottom one a slot'}${part}`;
  };
  const boxJoint = (to: string, sideWall: boolean): Joint => ({
    type: 'glue', to, count: 1,
    size: `box joint, ${fg.n} fingers and slots of ${frac(fg.w)}" (${fingerText(sideWall)}): epoxy`,
    note: 'D-118: glued with epoxy thickened just enough not to run, brushed on every finger and slot face; square the box on the deck and check the diagonals. Seal the end grain of the fingers with the box\'s first coat.',
  });
  const fillet = (to: string): Joint => ({ type: 'glue', to, count: 1, size: '3/8" epoxy fillet', note: 'floor captured between the walls, which reach the deck' });
  // Lid frame corner: the end piece's END GRAIN meets the inner face of the side, flush with the side's end, so a Domino cannot sit there (a 4x20 is 0.67" long in a 0.75" piece and the
  // face is only 0.71" tall). A shop-made loose tenon in a mortise in BOTH pieces: a third of the frame thickness thick, as wide as leaves `endMin` of solid wood between the mortise and the
  // side's end (and the same at the edges of the end piece), `p.tenonDepthIn` deep in each. endMin = the Domino wall minimum rounded up to 1/16 in.
  const frameT = pl + rimT;
  const endMin = Math.ceil(p.dominoMinWallIn * 16 - 1e-9) / 16;
  const tenT = Math.max(0.125, Math.round((frameT / 3) * 16) / 16), tenW = Math.floor(Math.max(0.25, rimW - 2 * endMin) * 16 + 1e-9) / 16, tenD = p.tenonDepthIn;
  const lidTenon = (to: string, pts: Vec3[], what: string): Joint => ({
    type: 'mortise-tenon', to, count: 1,
    size: `${frac(tenT)}" × ${frac(tenW)}" × ${frac(tenD)}" deep loose tenon (both parts mortised), ${frac((rimW - tenW) / 2)}" of wood left beyond the mortise ends`,
    note: `light frame (no load path through the tenon): lid frame corner; ${what}`, at: pts,
  });
  const deckId = 'deck';

  // ── Tray: the deck is the floor when the box stands on it; a raised box (forward) keeps its own ply floor ──
  if (!g.deckFloor) {
    parts.push(box(ctx, { ...common, id: 'storage-bottom', name: 'Storage box floor', mat: 'ply', thin: true, edges: 'captured', fab: 'shaper-origin',
      ...span([x0 + wt, x1 - wt], [-(hw - wt), hw - wt], [zBot, zBot + pl]),
      joints: ['storage-side-L', 'storage-side-R', 'storage-end-aft', 'storage-end-fore'].map(fillet),
      notes: `Interior volume target ${p.storageVolumeIn3} in³ (D-19). The raised box has no deck under it, so it keeps its own floor; two ${p.storageDrainDiaIn}" drain holes at the aft corners go through it (D-83: bare epoxy-lined bores; the Extreme spec lines them with stainless nipples, D-41).` }));
  }
  const deckJoint = (): Joint[] => g.deckFloor ? [{ type: 'glue', to: deckId, count: 1, size: `bedded in thickened epoxy, a ${frac(BOX_FILLET_IN)}" epoxy fillet inside`, note: 'D-118: the oak wall\'s bottom edge stands on the epoxy-sealed deck, bedded in thickened epoxy, with a fillet inside (the deck is the box floor) and a small bead outside' }] : [];
  const wallNote = (what: string, len: number) => `D-118: solid oak ${frac(wt)}" thick, ${frac(wallH)}" tall and ${frac(len)}" long once its fingers are sanded flush (the box's outside ${what}; cut it ${frac(len + 2 * FINGER_PROUD_IN)} long), the grain running along the wall; planed from 4/4. The box joints are cut in both ends (${fg.n} fingers and slots of ${frac(fg.w)}" up the ${frac(wallH)}" height, counted from the bottom edge). Its top edge is the gasket seat: plane it flat and square, and break only the outside top corner (1/16").`;
  for (const [tag, y] of [['L', hw - wt / 2], ['R', -(hw - wt / 2)]] as const) {
    parts.push(box(ctx, { ...common, id: `storage-side-${tag}`, partNo: 'storage-side', name: `Storage box side ${tag}`, mat: 'oak', grain: 'x', fab: 'table-saw',
      ...span([x0, x1], [y - wt / 2, y + wt / 2], [zBot, zWallTop]),
      stock: { t: wt, w: wallH, l: x1 - x0 + 2 * FINGER_PROUD_IN }, // the fingers stand proud at both ends and are sanded flush
      joints: [boxJoint('storage-end-aft', true), boxJoint('storage-end-fore', true), ...deckJoint()],
      notes: wallNote('length', x1 - x0) }));
  }
  for (const [tag, xa, xb] of [['aft', x0, x0 + wt], ['fore', x1 - wt, x1]] as const) {
    parts.push(box(ctx, { ...common, id: `storage-end-${tag}`, partNo: 'storage-end', name: `Storage box ${tag} end`, mat: 'oak', grain: 'y', fab: 'table-saw',
      ...span([xa, xb], [-(hw - wt), hw - wt], [zBot, zWallTop]),
      stock: { t: wt, w: wallH, l: 2 * hw + 2 * FINGER_PROUD_IN },
      joints: [boxJoint('storage-side-L', false), boxJoint('storage-side-R', false), ...deckJoint()],
      notes: wallNote('width', 2 * hw) }));
  }

  // ── Lid: oak frame (rim) capturing the ply panel, two battens under the panel ──
  parts.push(box(ctx, { ...common, id: 'storage-lid', name: 'Storage lid panel', mat: 'ply', thin: true, edges: 'captured', fab: 'table-saw',
    ...span([lidX0 + rimAftW, lidX1 - rimW], [-(hw - rimW), hw - rimW], [zTop - pl, zTop]),
    stock: { t: pl, w: 2 * (hw - rimW) + 0.5, l: lidX1 - lidX0 - rimW - rimAftW + 0.5 },
    joints: ['storage-rim-side-L', 'storage-rim-side-R', 'storage-rim-end-aft', 'storage-rim-end-fore'].map((to): Joint => ({
      type: 'rabbet', to, count: 1, size: `${frac64(pl)} deep (the panel's own thickness, so its top is flush with the frame) × 1/4`, note: 'panel captured in the frame (cut size includes the tongue); epoxy-sealed',
    })),
    // D-89: the letters shrink to fit a shorter lid (11 letters at 3/4 of their height each, 1/2 in margin), never over 1-1/2 in
    ...(p.storageLidLettering ? { legend: { text: 'DO NOT STEP', face: 'top', process: 'laser score (side-by-side passes), filled with black epoxy or a paint marker and sanded flush before the panel is sealed', lineIn: p.storageLegendLineIn, letterHeightIn: Math.max(0.5, Math.min(1.5, Math.floor(((lidX1 - lidX0 - rimW - rimAftW - 0.5) / (11 * 0.75)) * 8) / 8)), depthIn: p.storageLegendDepthIn } } : {}),
    notes: `Ply lid panel captured in the oak frame, its top flush with the frame's; the frame underside seals on the gasket. ${p.storageLidLettering ? 'The top face is engraved DO NOT STEP (D-58)' : 'No lettering (D-58, Eric 2026-12-16)'}: the lid is a seat-cushion box lid, not a step, and is NOT strengthened for a standing adult; the rest-load check leaves it out for that reason.` }));
  const rz: [number, number] = [zTop - pl - rimT, zTop];
  // Round 2: the corner mortise is centered low enough to stay 1/16 in under the rabbet floor (centered on the frame it broke into the rabbet wall).
  const zMid = Math.min((rz[0] + rz[1]) / 2, rz[1] - pl - tenT / 2 - 1 / 16); // the rabbet is the panel's thickness deep
  const cornerPts = (xs: number, ys: number): { side: Vec3; end: Vec3 } => ({ side: [xs, ys, zMid], end: [xs, ys, zMid] });
  for (const [tag, y] of [['L', hw - rimW / 2], ['R', -(hw - rimW / 2)]] as const) {
    const sideP = box(ctx, { ...common, id: `storage-rim-side-${tag}`, partNo: 'storage-rim-side', name: `Storage lid frame side ${tag}`, mat: 'oak', grain: 'x',
      ...span([lidX0, lidX1], [y - rimW / 2, y + rimW / 2], rz) });
    const yFace = Math.sign(y) * (hw - rimW); // the side's inner face
    sideP.joints = (['aft', 'fore'] as const).map((e) => lidTenon(`storage-rim-end-${e}`, [localPoint(sideP.transform, cornerPts(e === 'aft' ? lidX0 + rimAftW / 2 : lidX1 - rimW / 2, yFace).side)], 'the mortise is in the inner face of this side'));
    parts.push(sideP);
  }
  for (const [tag, xa, xb] of [['aft', lidX0, lidX0 + rimAftW], ['fore', lidX1 - rimW, lidX1]] as const) {
    const endP = box(ctx, { ...common, id: `storage-rim-end-${tag}`, partNo: 'storage-rim-end', name: `Storage lid frame ${tag} end`, mat: 'oak', grain: 'y',
      ...span([xa, xb], [-(hw - rimW), hw - rimW], rz),
      ...(tag === 'aft' ? { notes: `D-89: the lid frame is ${frac(p.storageLidAftGapIn)}" shorter than the box at its aft end, so this end's aft face stands ${frac(p.storageLidAftGapIn)}" forward of the box's aft wall face, off the transom backers and the sash-lock blocks the wall stands against: the hinge pin is above the lid, so this end's lower corner swings about 1/32" aft as the lid starts to open, and flush it would rub them. The aft gasket is set in to match, still under this end.` } : {}) });
    endP.joints = (['L', 'R'] as const).map((sd) => lidTenon(`storage-rim-side-${sd}`, [localPoint(endP.transform, cornerPts((xa + xb) / 2, (sd === 'L' ? 1 : -1) * (hw - rimW)).end)], 'the mortise is in the end grain of this piece'));
    parts.push(endP);
  }
  const inner = lidX1 - lidX0 - rimW - rimAftW;
  // D-53: three battens once the lid is long enough, so three sit under the rated item's footprint and the lid carries a light cooler (lid-load row).
  // D-89: the shorter lid behind the fixed strip keeps all three (two would each take half the item and fail the lid-load row).
  const nBatten = inner >= 9 ? 3 : inner >= 6 ? 2 : inner >= 4 ? 1 : 0;
  for (let n = 1; n <= nBatten; n++) {
    const bx = lidX0 + rimAftW + (inner * n) / (nBatten + 1);
    parts.push(box(ctx, { ...common, id: `storage-lid-batten-${n}`, partNo: 'storage-lid-batten', name: `Storage lid batten ${n}`, mat: 'oak', grain: 'y',
      ...span([bx - BATTEN_X_IN / 2, bx + BATTEN_X_IN / 2], [-(hw - rimW), hw - rimW], [zTop - pl - rimT, zTop - pl]),
      joints: [{ type: 'glue', to: 'storage-lid', count: 1, note: 'thickened epoxy, the lid face down on a flat bench and weighted for 24 h (no screws: nothing goes through the thin panel)' }, { type: 'glue', to: 'storage-rim-side-L', count: 1, note: 'end butted to the frame side, thickened epoxy (no dado)' }, { type: 'glue', to: 'storage-rim-side-R', count: 1, note: 'end butted to the frame side, thickened epoxy (no dado)' }],
      notes: 'Stiffens the lid panel against sagging under a light cooler or a hand (the thin panel alone would sag): cut to the clear span between the frame sides, glued to the panel\'s underside (lid face down, weighted) and butted to the frame sides with thickened epoxy, the lid face down and weighted for 24 h (no screws through the thin panel). The lid is engraved DO NOT STEP and is not a step (D-58); the lid-load row sizes the battens for the rated lid load (D-53).' }));
  }

  // ── Gasket: closed-cell bulb strip on the wall tops, under the frame ──
  // D-118: one strip width all round, as wide as the aft wall top left under the lid frame (the frame's aft end is set in by storageLidAftGapIn), so it sits on oak everywhere.
  const gz: [number, number] = [zWallTop, zWallTop + g.gasket];
  const gw = Math.max(0.125, wt - p.storageLidAftGapIn);
  const gasketSpec = { ...common, mat: 'fixed', kind: 'purchased', material: 'EPDM bulb seal', fab: 'buy', group: 'storage', step: STEP.finish,
    sourcing: { vendor: 'McMaster-Carr (EPDM bulb gasket, adhesive back)', costUsd: 12 } } as const;
  for (const [tag, y] of [['L', hw - wt / 2], ['R', -(hw - wt / 2)]] as const) {
    const yG = Math.sign(y) * (hw - wt + gw / 2); // flush with the wall's inside edge, so the strips meet the aft one at the corners
    parts.push(box(ctx, { ...gasketSpec, id: `storage-gasket-side-${tag}`, partNo: 'storage-gasket-side', name: `Lid gasket side ${tag}`,
      massLb: GASKET_LB_PER_IN * (lidX1 - lidX0), ...span([lidX0, lidX1], [yG - gw / 2, yG + gw / 2], gz), notes: `A ${frac(gw)}" wide strip (no wider) on the oak wall top, flush with its inside edge (D-118). Compresses 25% under the frame; no gap at the corners (continuous strip, spliced at a corner).` }));
  }
  parts.push(box(ctx, { ...gasketSpec, id: 'storage-gasket-end-aft', partNo: 'storage-gasket-end', name: 'Lid gasket aft end',
    massLb: GASKET_LB_PER_IN * 2 * yIn, ...span([lidX0, lidX0 + gw], [-yIn, yIn], gz),
    notes: `On the aft wall top, its aft edge ${frac(p.storageLidAftGapIn)}" in from the box's aft face, so it lies under the lid frame's aft end, which is set in by the same amount (D-89).` }));
  // D-89: across the front the gasket stands on the fixed strip's aft face, between it and the lid frame's fore face (the lid closes onto it about the hinge pin above).
  parts.push(box(ctx, { ...gasketSpec, id: 'storage-gasket-end-fore', partNo: 'storage-gasket-end', name: 'Lid gasket fore end (on the strip)',
    massLb: GASKET_LB_PER_IN * 2 * hw, ...span([lidX1, xh], [-hw, hw], [gz[1], zTop - 0.125]),
    notes: 'On the aft face of the fixed strip, its top 1/8" below the lid top (the hinge knuckles sit over the joint): the lid frame\'s fore face closes onto it.' }));

  // ── D-89: the fixed strip across the fore end of the box top. One oak board as deep as the lid stands over the wall tops, its underside grooved between a hinge leg
  // (aft, the lid frame's width, under the hinge leaves) and a fore leg (on the fore wall), so it is a stiff U across the box at about two-thirds of the solid board's mass.
  // Two oak end blocks fill the groove where the board sits on the side walls, so the box stays closed at its sides. Glued (thickened epoxy) to all three walls (D-118: no coaming). ──
  {
    const zg = zTop - STRIP_TOP_IN;
    const outline: Array<[number, number]> = [[xh, zWallTop], [xh + rimW, zWallTop], [xh + rimW, zg], [x1 - wt, zg], [x1 - wt, zWallTop], [x1, zWallTop], [x1, zTop], [xh, zTop]];
    parts.push(profilePart(ctx, { ...common, id: 'storage-strip', partNo: 'storage-strip', name: 'Storage box fixed strip', mat: 'oak', grain: 'z', fab: 'table-saw',
      outline, depth: 2 * hw, basis: 'xz', origin: [0, hw, 0], stock: { t: zTop - zWallTop, w: x1 - xh, l: 2 * hw },
      joints: [
        { type: 'glue', to: 'storage-end-fore', count: 1, note: 'thickened epoxy, its fore leg on the fore wall top' },
        { type: 'glue', to: 'storage-side-L', count: 1, note: 'thickened epoxy, its ends on the side wall tops' },
        { type: 'glue', to: 'storage-side-R', count: 1, note: 'thickened epoxy, its ends on the side wall tops' },
      ],
      notes: `D-89: oak ${frac(zTop - zWallTop)}" thick, ${frac(x1 - xh)}" wide (fore-aft) and the full ${frac(2 * hw)}" width of the box, its top flush with the lid top. Its underside is grooved ${frac(zg - zWallTop)}" deep between a ${frac(rimW)}" hinge leg (aft: the hinges' fixed leaves screw into it) and a ${frac(wt)}" fore leg on the fore wall, end to end (table saw, several passes); the end blocks fill the groove over the side walls. The lid is hinged on its aft edge, so the lid is shorter and opens past upright onto the seat back.` }));
    for (const { s: sg, tag } of SIDES) {
      parts.push(box(ctx, { ...common, id: `storage-strip-end-${tag}`, partNo: 'storage-strip-end', name: `Strip end block ${tag}`, mat: 'oak', grain: 'x',
        ...span([xh + rimW, x1 - wt], sg > 0 ? [hw - wt, hw] : [-hw, -(hw - wt)], [zWallTop, zg]),
        joints: [{ type: 'glue', to: 'storage-strip', count: 1, note: 'thickened epoxy into the end of the groove' }, { type: 'glue', to: `storage-side-${tag}`, count: 1, note: 'thickened epoxy on the side wall top' }],
        notes: `Oak filler ${frac(x1 - wt - xh - rimW)}" × ${frac(wt)}" × ${frac(zg - zWallTop)}" at the end of the strip's groove, over the side wall, so the box is closed at its side (D-89).` }));
    }
  }

  // ── Hinges (fore edge, so the lid opens up and aft; the removable back is aft-leaning over the lid) and latches ──
  // Outboard of the stiles when there is room, else between them; the stiles lean over the lid just behind the hinges.
  const outY = sup.W / 2 + 0.75 + HINGE_W_IN / 2;
  const inY = sup.W / 2 - sup.fw - 0.75 - HINGE_W_IN / 2;
  const hingeY = !sup.rear || outY <= hw - HINGE_W_IN / 2 - 0.25 ? Math.min(outY, hw - HINGE_W_IN / 2 - 0.25) : Math.max(inY, HINGE_W_IN / 2);
  // D-89: the hinges lie flat on top of the joint between the fixed strip and the lid, the pin over the gasket gap, so the lid swings up and aft about it and its fore face
  // moves away from the strip. #8 x 5/8 (D-72) into the lid frame's fore end and into the strip's hinge leg, both oak.
  const rear = p.storageLocation === STORAGE_LOCATION.rearOverAxle;
  const hingeRimFit = pickWoodScrew(8, LEAF_IN, pl + rimT);
  const hingeStripFit = pickWoodScrew(8, LEAF_IN, zTop - zWallTop);
  const hingeMid = (lidX1 + xh) / 2;
  for (const { s: sg, tag } of SIDES) {
    // An under-seat box has the seat cushion on its lid: no hinges there (the cushion holds the lid; it lifts off, a known gap, D-89).
    if (rear) parts.push(box(ctx, { ...common, id: `storage-hinge-${tag}`, partNo: 'storage-hinge', name: `Lid hinge ${tag}`, mat: 'fixed', massLb: HINGE_MASS_LB,
      kind: 'purchased', material: `${stainless(p)} butt hinge`, fab: 'buy', step: STEP.seatStorage, ...span([hingeMid - HINGE_H_IN / 2, hingeMid + HINGE_H_IN / 2], [sg * hingeY - HINGE_W_IN / 2, sg * hingeY + HINGE_W_IN / 2], [zTop, zTop + 2 * HINGE_PIN_ABOVE_IN]),
      sourcing: { vendor: `McMaster-Carr (${stainless(p)} surface-mount butt hinge, 2½" × 1½" open, ¾" leaves)`, costUsd: 9 },
      joints: [{ type: 'screw', to: 'storage-rim-end-fore', count: 3, diaIn: SCREW_DIA_IN[8], fit: hingeRimFit, size: `${screwText(hingeRimFit)} stainless, down into the top of the lid frame's fore end` }, { type: 'screw', to: 'storage-strip', count: 3, diaIn: SCREW_DIA_IN[8], fit: hingeStripFit, size: `${screwText(hingeStripFit)} stainless, down into the top of the strip's hinge leg` }],
      notes: 'D-89: lies flat on top of the joint between the fixed strip and the lid, the knuckle over the gasket gap (ease both top edges at the joint so it beds down). The lid swings up and aft about it, past upright, and rests on the upright seat back; with the back flipped flat it folds right over and lies open on the strip\'s bumpers.' }));
    // D-89: with the back flipped flat the lid folds right over; folded shut the two leaves hold it a leaf stack above the strip, so a bumper that tall near the strip's fore
    // edge, under each lid frame side, takes the lid's weight on the strip instead of prying on the 3/4" leaves.
    if (rear) parts.push(cylinder(ctx, { ...common, id: `storage-bumper-${tag}`, partNo: 'storage-bumper', name: `Lid rest bumper ${tag}`, mat: 'fixed', massLb: BUMPER_MASS_LB,
      kind: 'purchased', material: 'self-stick rubber bumper', fab: 'buy', step: STEP.finish, axis: 'z', radius: BUMPER_DIA_IN / 2, length: BUMPER_H_IN,
      center: [x1 - BUMPER_SET_IN, sg * (hw - rimW / 2), zTop + BUMPER_H_IN / 2],
      sourcing: { vendor: `Clear self-stick rubber bumper, ${frac(BUMPER_DIA_IN)}" round × ${frac(BUMPER_H_IN)}" tall (a hardware-store pack of them, about $4; two used)`, costUsd: 2 },
      notes: `Stuck on the strip top, its center ${frac(BUMPER_SET_IN)}" in from the strip's front edge and over the lid frame side. With the seat back flipped flat the lid folds right over and lies open on the two bumpers: as tall as the two hinge leaves folded together, so the strip carries the lid, not the hinges (D-89).` }));
    // D-119 (Eric, 2026-12-16): a SASH LOCK per side instead of the oak turn-buttons. Its cam body is screwed to the top of the lid frame's aft rail (widened for it,
    // storageLidAftRailWidthIn), its aft edge at the rail's aft face; its keeper is screwed to the top of an oak block glued to the transom's inner face, filling the rear lane
    // between the transom and the aft wall, the block's top level with the lid top, the keeper at the block's front edge. Turning the cam into the keeper pulls the lid aft and
    // holds its aft rail down on the gasket. Both lie across the sled, centered where the turn-buttons were, clear of the rear lamp clip in the hand-hold (|y| < 2.25, D-64).
    if (rear) { // an under-seat box has the seat cushion and back on and around its lid: no locks there (the cushion holds the lid; a known gap, D-89)
    const ly = sg * Math.min(hw - 3, 8.5);
    const xTi = L.xRear + L.transom;
    const blockX: [number, number] = [xTi, x0];
    const blockZ: [number, number] = [zTop - LOCK_BLOCK_H_IN, zTop];
    const blockId = `storage-lock-block-${tag}`;
    const holeY = [ly - SASH_LOCK.holes / 2, ly + SASH_LOCK.holes / 2];
    parts.push(box(ctx, { ...common, id: blockId, partNo: 'storage-lock-block', name: `Sash-lock block ${tag}`, mat: 'oak', grain: 'y',
      ...span(blockX, [ly - LOCK_BLOCK_W_IN / 2, ly + LOCK_BLOCK_W_IN / 2], blockZ),
      joints: [{ type: 'glue', to: 'transom-rear', count: 1, note: 'thickened epoxy to the inside face of the rear transom (it fills the lane behind the box)' }],
      notes: `Oak block ${frac(blockX[1] - blockX[0])}" × ${frac(LOCK_BLOCK_W_IN)}" × ${frac(LOCK_BLOCK_H_IN)}" (grain across the sled), its top level with the lid top: the sash lock's keeper is screwed down into it (D-119).` }));
    // The keeper on the block top, at its front edge (toward the lid); the body on the aft rail top, its aft edge at the rail's aft face. The cam reaches across the lid's aft gap.
    // D-72: the sled's #8 wood screws (the #8 x 5/8 is the one for hardware into thin stock)
    const keeperFit = pickWoodScrew(8, SASH_LOCK.plate, blockZ[1] - blockZ[0]);
    const bodyFit = pickWoodScrew(8, SASH_LOCK.plate, pl + rimT);
    const keeperX: [number, number] = [x0 - SASH_LOCK.keeperW, x0];
    const bodyX: [number, number] = [lidX0, lidX0 + SASH_LOCK.bodyW];
    const lockVendor = 'Window sash lock (cam body and keeper), 66 mm long, satin nickel: Eric bought them (ESTIMATE about $5 a lock)';
    const bodyP = box(ctx, { ...common, id: `storage-sash-lock-${tag}`, partNo: 'storage-sash-lock', name: `Lid sash lock ${tag}`, mat: 'fixed', massLb: SASH_LOCK.bodyLb, kind: 'purchased',
      material: 'sash lock cam body (zinc, nickel-plated)', fab: 'buy', step: STEP.finish, removable: false,
      ...span(bodyX, [ly - SASH_LOCK.len / 2, ly + SASH_LOCK.len / 2], [zTop, zTop + SASH_LOCK.bodyH]),
      sourcing: { vendor: lockVendor, costUsd: 5 },
      joints: [{ type: 'screw', to: 'storage-rim-end-aft', count: 2, diaIn: SCREW_DIA_IN[8], fit: bodyFit, at: [],
        size: `${screwText(bodyFit)} stainless (if a #8 head is too big for the lock's holes, use the screws that came with it, no longer than this), down through the body's two holes into the lid frame's aft rail` }],
      notes: `D-119: the cam body lies across the sled on the lid frame's aft rail, its aft edge at the rail's aft face (the rail is ${frac(rimAftW)}" wide so the body sits on full-depth oak, clear of the panel rabbet). Its cam turns aft across the ${frac(p.storageLidAftGapIn)}" gap into the keeper on the block: that pulls the lid aft and holds its aft rail down on the gasket. Hold both parts in place with the lid closed on its gasket and try the cam before you drill (if it is short, set the keeper up to 1/16" past the block's front edge).` });
    bodyP.joints![0].at = holeY.map((y) => localPoint(bodyP.transform, [(bodyX[0] + bodyX[1]) / 2, y, zTop])); // on the body's underside, the rail top
    parts.push(bodyP);
    const keeperP = box(ctx, { ...common, id: `storage-lock-keeper-${tag}`, partNo: 'storage-lock-keeper', name: `Lid sash-lock keeper ${tag}`, mat: 'fixed', massLb: SASH_LOCK.keeperLb, kind: 'purchased',
      material: 'sash lock keeper (zinc, nickel-plated)', fab: 'buy', step: STEP.finish,
      ...span(keeperX, [ly - SASH_LOCK.len / 2, ly + SASH_LOCK.len / 2], [zTop, zTop + SASH_LOCK.keeperH]),
      sourcing: { vendor: 'comes with the sash lock', costUsd: 0 },
      joints: [{ type: 'screw', to: blockId, count: 2, diaIn: SCREW_DIA_IN[8], fit: keeperFit, at: [],
        size: `${screwText(keeperFit)} stainless (or the screws that came with the lock), down through the keeper's two holes into the block` }],
      notes: 'D-119: the keeper lies across the sled on the block top, at its front edge, its hook facing the lid.' });
    keeperP.joints![0].at = holeY.map((y) => localPoint(keeperP.transform, [(keeperX[0] + keeperX[1]) / 2, y, zTop])); // on the keeper's underside, the block top
    parts.push(keeperP);
    }
    // Drains: Extreme: a stainless nipple flange at the aft corner; the hole goes through the deck (and the floor panel when the box has one). Standard (D-83): the bare epoxy-lined hole, recorded as a hole joint (joinery.ts).
    if (p.weatherSpec === WEATHER_SPEC.extreme) {
      const r = p.storageDrainDiaIn / 2 + 0.125;
      parts.push(cylinder(ctx, { ...common, id: `storage-drain-${tag}`, partNo: 'storage-drain', name: `Drain nipple ${tag}`, mat: 'fixed', massLb: DRAIN_MASS_LB, kind: 'purchased',
        material: `${stainless(p)} drain nipple`, fab: 'buy', step: STEP.finish, axis: 'z', radius: r, length: 0.2,
        center: [x0 + wt + 1.5, sg * (yIn - 1.2), g.floorZ + 0.1],
        sourcing: { vendor: `McMaster-Carr (${stainless(p)} tube fitting, ⅜")`, costUsd: 5 },
        joints: [{ type: 'glue', to: g.deckFloor ? deckId : 'storage-bottom', count: 1, note: 'nipple epoxied into the hole so no cut ply edge is exposed' }],
        notes: g.deckFloor
          ? `${p.storageDrainDiaIn}" hole through the deck at the aft corner (the deck is the box floor), nipple epoxied in so no cut ply edge is exposed. Fair the sealed deck with microballoon-thickened epoxy (bought under this spec) to fall about 1/8" toward each drain so the box does not hold water.`
          : `${p.storageDrainDiaIn}" hole through the floor panel, nipple epoxied in so no cut ply edge is exposed.` }));
    }
  }
  // D-89: no lid stay: the lid opens past upright and rests on the upright seat back (lidOpenAngleDeg).
  // The lash points (D-rings) moved onto the heads of the side ribs (D-76, side-ribs.ts); the screwed lash doublers are gone.
  return parts;
}
