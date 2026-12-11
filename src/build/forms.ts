/**
 * Forms and templates (Phase 4, output 5): full-scale, dimensioned SVG drawings derived from the model, plus a tiler that splits a drawing onto US Letter pages for printing. Plain TS, no three.js.
 *
 * Every drawing is in real inches (the viewBox is in inches) with a title block (name, scale 1:1, units, the design revision), key dimensions as text and dimension lines, and a 1 in check
 * square. The outline of the thing to cut is an outside cut (black) so Shaper Origin can cut it; the dimension layer is guides (blue). Nothing here is hand-entered: curves and stations come
 * from the layout, the parts' meshes and the params. The revision stamp is a hash of the params state (never the wall clock), unless the caller passes `opts.date`.
 *
 * Drawings (ids): 'side-form' (a: the cleat-line template and the S-ramp), 'rail-form' (b), 'crown-templates' (c: handlebow and bow bulkhead), 'brake-flap-template' (d), 'brake-knee-template' (e),
 * 'end-templates' (f: plywood copies of the transom and the bow bulkhead, tried on the built hull before the oak is cut, D-94), 'sheer-template' (g: the curve the four gunwale bands are sawn to, D-105), 'bridle-tongue-template' (h: the tongue's outline, to flush-trim the oak T),
 * 'brake-shoe-template' (i: the shoe block's side profile with its curve to the tire, and a radius gauge).
 *
 * Each drawing also says how to BUILD the form (Eric 2026-10-12: "am I cutting out two pieces of plywood in that shape?"): `FormDrawing.build` is an ordered list of steps (material and
 * thickness, how many layers or pieces cut to which line, how they stack and fasten, the base, the braces, ribs or cleats and their spacing, the tape, the spring-back, the clamping), every
 * number derived from the form geometry and the strip sizes. The steps are printed in a HOW TO BUILD IT panel in the title block, with a section sketch for the rail form and the S-ramp.
 */
import type { Params } from '../params';
import { computeLayout, outerHalfWidth, samples, sideTopAt, type Layout } from '../model/layout';
import { bowGeometry } from '../model/handle';
import { bulkheadCornerRadius, sheerBlank, transomTopOutline } from '../model/body';
import type { Part, Vec2 } from '../model/types';
import { flatPattern } from './flat';
import { epoxyTimeFactor } from './finishing';
import { fractionText, roughFrac } from './units';
import { brakeOf, cutListFor } from './part-drawings';
import { analyzeShaperPart } from './shaper-svg';
import { LASER_MAX_WIDTH_IN, clipShape, emptyShape, fitToBed, type LaserItem, type LaserShape } from './laser-svg';
import {
  ANNOTATION_ATTRS, bbox, checkSquareEls, circleD, dimensionEls, distToPoly, esc, fmt, frac, guideEl, hash6, pathEl, pointInPoly, polyD, rectLoop, roundEndSlot, svgDocument, textEl, type Xf,
} from './svg-util';
import { transformPoint, worldAABB } from '../model/bounds';

/** Process constants (shop practice, not design numbers). */
/** Thickness (in) of the hardboard / MDF the templates and ramp ribs are cut from. Templates are cut on the laser (D-86), where 1/4 in Baltic birch plywood cuts cleaner than hardboard and lasts longer. */
export const TEMPLATE_STOCK_IN = 0.25;
export const RIB_STOCK_IN = 0.75;
/** The margin the mirror-ramp cap has beyond the web edge on each side (in): the outer ribs stand 3/8 in past the web edge, so the cap just covers them. */
const CAP_MARGIN_IN = 0.5;
/**
 * The mirror-ramp cap is a plain rectangle this much wider than the web each side (in): the cap carries the cleats over its whole length, so a cleat
 * (3/4 in on edge, set against a 1/8 in scrap) must stand on it along the sheer of either side's web (the right web lies on the bench the other way round).
 */
const MIRROR_CAP_MARGIN_IN = 1.5;
/** The sheer cleats stand on edge (in tall), so a band cannot ride over them. On the flat part the band top is about 1.4 in above the bench (the template, the web and a band), so 2 in leaves it 5/8 in to stand proud (D-102). */
export const CLEAT_TALL_IN = 2;
/** The ramp caps run this much past the web's bow end so the bow end stop stands on the cap. (How far the gunwale band stands past each web end is `gunwaleEndLongIn`, D-93.) */
const CAP_PAST_BOW_IN = 2;
/** Screws along the edges of the side-form template (in), shop practice: about one every 12 in. */
const TEMPLATE_SCREW_SPACING_IN = 12;
/** Edge stops along the web's straight bottom edge, a bench: about one every 12 in (shop practice). */
const EDGE_STOP_SPACING_IN = 12;
/**
 * Hold-down for the side glue-ups (shop practice): no clamp can get a jaw under a web lying on a template screwed to a bench top, so the bands are weighted
 * with bags of sand: a small bag every `SANDBAG_SPACING_IN` along each band, and `S_BAGS` bigger bags across the web on the S to hold it hard on the ramp.
 */
export const SANDBAG_SPACING_IN = 6;
const SANDBAG_LB = 5;
const S_BAGS = 4;
const S_BAG_LB = 10;
/**
 * Least height (in) of a ramp rib anywhere (D-102): the rib's profile sits on this constant base, so the tips are a stout 3/4 in tall (a thin sliver of MDF chips under the router and snaps in the hand).
 * It is also the thickness of the template's flush-trimmed under layer: the rib base plus the 1/4 in cap is where the web's underside starts.
 */
export const RIB_BASE_IN = 0.75;
/** Spacing (in) of cleats and clamps along a bend: "every 4 to 5 in" (HULL_STEP, build-utils.ts). */
export const CLEAT_SPACING_IN = 4.5;
/** Cut this much deeper than the stock (in). */
const BREAKTHROUGH_IN = 0.02;
/** Rail form: straight lead-in ahead of the S start (in), depth of the form body behind the face (in). */
export const RAIL_FORM_LEAD_IN = 12;
export const FORM_DEPTH_IN = 4;
/** Station spacing (in) of the offset table on the rail form. */
const OFFSET_STEP_IN = 2;
/** Spring-back allowance range, as a fraction of the turn-in (noted on the drawing, not applied: confirm with a dry strip). */
export const SPRINGBACK_RANGE: [number, number] = [0.05, 0.1];
/** Template band (in) kept below a crown curve. */
const CROWN_BAND_IN = 2;
/** Building the forms (shop practice): MDF layer thickness, the plywood base, the hardboard caul, the screw spacing in a layer stack and the room on the base in front of a form face (in). */
export const FORM_LAYER_IN = 0.75;
export const FORM_BASE_IN = 0.75;
/** Thickness of the stiff wall left behind the face of the counter-form (in): it spreads the clamp pressure between the stations. */
export const COUNTER_WALL_IN = 2;
/** Room left in the counter-form channel beyond the strips' thickness (in): packing tape on both faces, the glue line and the squeeze-out. */
export const COUNTER_CLEARANCE_IN = 1 / 32;
/** Guide hole through a laser-cut template for a 1/8 in drill (in): 9/64. */
const GUIDE_HOLE_IN = 9 / 64;
const STACK_SCREW_IN = 6;
/** The rail form stands this much taller than the rail is deep, so the strips never ride over its top (in). */
const FORM_OVERHEIGHT_IN = 0.5;
/** Spring-clamp spacing along the rail strips' straight overhang, on the fence (in). */
const OVERHANG_CLAMP_IN = 5;
/** The rail strips stand this far past the form's bow end (the form's last inches are straight), so the rail has its trim allowance at the bow too (round-3 review, B1) (in). */
export const RAIL_BOW_EXTRA_IN = 1;
/** The rail glue-up's clamp time at 70 °F (h): the top of the glue card's clamp range; the 60 °F time follows the glue card's temperature factor. */
const RAIL_CLAMP_H_70F = 24;
/** Room on the rail-form base in front of the face for the strips, the caul and the clamp jaws (in). */
const BASE_FRONT_IN = 6;
/** Base overhang past the ends of a form or a ramp (in). */
const BASE_END_IN = 3;
/** HOW TO BUILD IT panel: text size and line pitch (in). */
const BUILD_TEXT_IN = 0.15, BUILD_LINE_IN = 0.21;
/** A screw or stock count rounded up to the next 5, for a shopping list ("about 60"). */
const up5 = (n: number): number => Math.ceil(n / 5 - 1e-9) * 5;
/** The 1/4 in plywood template, as the shopping list names it. */
const TEMPLATE_PLY = `${fractionText(TEMPLATE_STOCK_IN, 8)}" Baltic birch plywood`;

// Sheet layout (in): margins around the content for dimension lines, and the title block below it.
const MARGIN_IN = 1.3;
const TITLE_H_IN = 2;

export interface FormDim {
  key: string;
  label: string;
  /** The number (inches, a count, or degrees): for tests and sums. Shop text uses `text`. */
  valueIn: number;
  kind: 'length' | 'count' | 'angle';
  /** The value as the shop reads it: a fraction with the inch mark (`59-1/2"`), a count with its noun (`15 cleats`), or whole degrees (`11°`). Never a decimal. */
  text: string;
}
const lenDim = (key: string, label: string, valueIn: number): FormDim => ({ key, label, valueIn, kind: 'length', text: frac(valueIn) });
const countDim = (key: string, label: string, n: number, noun: string): FormDim => ({ key, label, valueIn: n, kind: 'count', text: `${n} ${n === 1 ? noun : noun.endsWith('s') ? noun : `${noun}s`}` });
const angleDim = (key: string, label: string, deg: number): FormDim => ({ key, label, valueIn: deg, kind: 'angle', text: `${Math.round(deg)}°` });

/** One step of building a form: what to make, in order. `sub` are its parts (a, b, c ...). */
export interface FormBuildStep { step: string; sub?: string[] }

export interface FormDrawing {
  id: string;
  title: string;
  fileName: string;
  svg: string;
  /** Size of the whole sheet (in). */
  widthIn: number;
  heightIn: number;
  dims: FormDim[];
  notes: string[];
  /** How to build the form or template, step by step. */
  build: FormBuildStep[];
  /** The shop shopping list for building this jig: stock (with thickness, count and rough size) and the screws, tape, glue and sand the build steps use. */
  materials: string[];
  /** What the XTool S1 laser cuts for this drawing (D-86), or absent when nothing here is laser work. */
  laser?: FormLaser[];
}

/** The laser work in a form drawing: the 1/4 in pieces (templates, patterns), as shapes in inches, ready to lay out on the bed. */
export interface FormLaser {
  /** `side-template`, `crown-templates` ...: the laser file's name stem. */
  id: string;
  title: string;
  material: string;
  thicknessIn: number;
  items: LaserItem[];
  /** Plain-word notes for the file (which layers, which face up, what the seam is). */
  notes: string[];
}

/** A small section sketch (not to scale) drawn in the title block: its size (in) and a draw function given its lower-left corner in sheet coordinates (y up). */
interface Sketch { w: number; h: number; title: string; draw: (at: Vec2, sheet: Xf) => { paths: string; labels: string } }

interface Plan {
  id: string;
  title: string;
  /** Content size (in): the part of the drawing inside the margins. */
  w: number;
  h: number;
  /** Draw the content; `place` maps content coordinates (u right, v up, origin lower left) to the sheet (SVG user units). */
  draw: (place: Xf) => string;
  dims: FormDim[];
  notes: string[];
  subtitle: string[];
  build: FormBuildStep[];
  materials: string[];
  sketch?: Sketch;
  laser?: FormLaser[];
}

/** Wrap a line of text to about `chars` characters. */
function wrap(t: string, chars: number): string[] {
  const out: string[] = [];
  let cur = '';
  for (const w of t.split(' ')) { if ((cur + ' ' + w).trim().length > chars && cur) { out.push(cur); cur = w; } else cur = (cur + ' ' + w).trim(); }
  if (cur) out.push(cur);
  return out;
}

function finishDrawing(plan: Plan, p: Params, date?: string): FormDrawing {
  const W = plan.w + 2 * MARGIN_IN;
  const rev = `revision ${hash6(JSON.stringify(p))}${date ? `, ${date}` : ''}`;
  const lines = [...plan.subtitle, `Scale 1:1 (full size), units: inches. Check the 1 in square before use.`, `Klondike sled, Troop 455. Design ${rev}.`];
  // The HOW TO BUILD IT panel: numbered steps, lettered sub-steps, wrapped to the room left by the sketch and the check square.
  const sk = plan.sketch;
  // a readable column, at most 11" wide (a long line on a 44" sheet is hard to follow); the sketch sits to its right
  const textW = Math.min(11, W - 0.8 - (sk ? sk.w + 0.5 : 0) - 1.9);
  const chars = Math.max(36, Math.floor(textW / (BUILD_TEXT_IN * 0.55)));
  const rows: Array<{ t: string; x: number; bold?: boolean }> = [{ t: 'HOW TO BUILD IT', x: 0.4, bold: true }];
  plan.build.forEach((st, i) => {
    wrap(`${i + 1}. ${st.step}`, chars).forEach((l, k) => rows.push({ t: l, x: k ? 0.7 : 0.4 }));
    (st.sub ?? []).forEach((sub, k) => wrap(`${String.fromCharCode(97 + k)}) ${sub}`, chars - 4).forEach((l, m) => rows.push({ t: l, x: m ? 1.0 : 0.7 })));
  });
  const headH = 0.75 + lines.length * 0.24;
  const panelH = rows.length * BUILD_LINE_IN + 0.2;
  const titleH = Math.max(TITLE_H_IN, headH + Math.max(panelH, sk ? sk.h + 0.6 : 0) + 0.35);
  const H = plan.h + 2 * MARGIN_IN + titleH;
  const place: Xf = ([u, v]) => [MARGIN_IN + u, H - (MARGIN_IN + titleH + v)];
  const sheet: Xf = ([x, y]) => [x, H - y]; // sheet coordinates: origin lower left of the whole sheet
  const tb: string[] = [];
  tb.push(guideEl(polyD(rectLoop(0.2, 0.2, W - 0.2, titleH - 0.2), sheet), { label: 'title block' }));
  tb.push(textEl(sheet([0.4, titleH - 0.55]), plan.title, 0.32, { bold: true, guide: true }));
  lines.forEach((l, i) => tb.push(textEl(sheet([0.4, titleH - 0.95 - i * 0.24]), l, 0.17, { guide: true })));
  const y0 = titleH - headH - 0.2;
  rows.forEach((r, i) => tb.push(textEl(sheet([r.x, y0 - i * BUILD_LINE_IN]), r.t, r.bold ? 0.19 : BUILD_TEXT_IN, { bold: r.bold, guide: true })));
  tb.push(checkSquareEls([W - 1.6, 0.35], sheet));
  let sketch = '';
  if (sk) {
    const at: Vec2 = [Math.min(0.4 + textW + 0.6, W - 1.9 - sk.w), y0 - 0.25 - sk.h];
    const d = sk.draw(at, sheet);
    tb.push(textEl(sheet([at[0], at[1] + sk.h + 0.25]), sk.title, 0.17, { bold: true, guide: true }), d.labels);
    sketch = `<g id="sketch">${d.paths}</g>`;
  }
  const body = plan.draw(place) + sketch + `<g id="titleblock" ${ANNOTATION_ATTRS}>${tb.join('')}</g>`;
  const desc = [plan.title, ...plan.subtitle, ...plan.notes, 'HOW TO BUILD IT:', ...plan.build.flatMap((st, i) => [`${i + 1}. ${st.step}`, ...(st.sub ?? []).map((x, k) => `   ${String.fromCharCode(97 + k)}) ${x}`)])].join('\n');
  const svg = svgDocument({ widthIn: W, heightIn: H, title: `${plan.title} (1:1)`, desc, body });
  return { id: plan.id, title: plan.title, fileName: `${plan.id}.svg`, svg, widthIn: W, heightIn: H, dims: plan.dims, notes: plan.notes, build: plan.build, materials: plan.materials, ...(plan.laser ? { laser: plan.laser } : {}) };
}

/** A rectangle (sketch inches, lower-left x, y, width, height) as a guide path at `at`, scaled by `k`. */
const skRect = (at: Vec2, k: number, sheet: Xf, x: number, y: number, w: number, h: number, dashed = false): string => guideEl(polyD(rectLoop(at[0] + x * k, at[1] + y * k, at[0] + (x + w) * k, at[1] + (y + h) * k), sheet), { dashed });
const skLine = (at: Vec2, k: number, sheet: Xf, a: Vec2, b: Vec2): string => guideEl(polyD([[at[0] + a[0] * k, at[1] + a[1] * k], [at[0] + b[0] * k, at[1] + b[1] * k]], sheet, false));
/** A label with a leader from a sketch point to the text (text position in sketch inches). */
const skLabel = (at: Vec2, k: number, sheet: Xf, pt: Vec2, tx: Vec2, text: string): { path: string; label: string } => ({
  path: skLine(at, k, sheet, pt, [tx[0] - 0.05 / k, tx[1] + 0.05 / k]),
  label: textEl(sheet([at[0] + tx[0] * k, at[1] + tx[1] * k]), text, 0.13, { guide: true }),
});

// ── Shared pieces ──
/** A shape with score lines added (the marks the laser draws on a template). */
const withScore = (s: LaserShape, lines: Vec2[][]): LaserShape => ({ ...s, score: [...s.score, ...lines] });
const outsideCut = (loop: Vec2[], place: Xf, depth: number, label: string): string => pathEl({ cutType: 'outside', d: polyD(loop, place), depthIn: depth + BREAKTHROUGH_IN, label });
const label = (place: Xf, at: Vec2, text: string, size = 0.18, anchor: 'start' | 'middle' | 'end' = 'start'): string => textEl(place(at), text, size, { anchor, guide: true });
const dimTo = (place: Xf, a: Vec2, b: Vec2, text: string, off = 0.6): string => dimensionEls(a, b, text, place, off);
/** A length for the shop: a fraction to 1/32 with the inch mark. */
const inch = (v: number): string => frac(v);

const pathLength = (pts: Vec2[]): number => pts.reduce((s, q, i) => (i ? s + Math.hypot(q[0] - pts[i - 1][0], q[1] - pts[i - 1][1]) : 0), 0);

/** The point and unit left-normal at arc length `s` along a polyline. */
function atArc(pts: Vec2[], s: number): { p: Vec2; n: Vec2 } {
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    if (acc + d >= s || i === pts.length - 1) {
      const t = d ? Math.max(0, Math.min(1, (s - acc) / d)) : 0;
      const dx = (pts[i][0] - pts[i - 1][0]) / (d || 1), dy = (pts[i][1] - pts[i - 1][1]) / (d || 1);
      return { p: [pts[i - 1][0] + t * (pts[i][0] - pts[i - 1][0]), pts[i - 1][1] + t * (pts[i][1] - pts[i - 1][1])], n: [-dy, dx] };
    }
    acc += d;
  }
  return { p: pts[0], n: [0, 1] };
}

// ── (a) The sandwich side: cleat-line template and the S-ramp ──
/**
 * The side form's geometry, shared by the form drawing and the assembly-step figures (`figures/sides.ts`): the web's flat pattern, the lines on it (u along the web from its rear end,
 * v up from its bottom edge), the cleats, and the two ramp profiles. Null when the model has no side web.
 */
export function sideFormGeometry(parts: Part[], p: Params, L: Layout = computeLayout(p)) {
  const web = parts.find((x) => x.id === 'side-L-web');
  const f = web && flatPattern(web);
  if (!web || !f) return null;
  const z0 = L.chineBot;
  const uOf = (x: number): number => f.toPattern([x, 0, 0])[0];
  const xs = samples(L.xSideStart, L.xSideEnd, 160);
  const line = (zOf: (x: number) => number): Vec2[] => xs.map((x) => [uOf(x), zOf(x) - z0] as Vec2);
  const sheer = line((x) => sideTopAt(L, x));
  const gunBot = line((x) => sideTopAt(L, x) - L.railBand);
  const chineTop = L.chineBot + L.chineH - z0;
  const innerChineBot = L.chineBot + L.ply + p.deckSlopIn - z0; // the inner chine band starts a deck + clearance up: the gap the deck edge rises into
  const sheerLen = pathLength(sheer);
  const nCleat = Math.ceil(sheerLen / CLEAT_SPACING_IN) + 1;
  const cleatStep = sheerLen / (nCleat - 1);
  const templateH = Math.max(...sheer.map((q) => q[1]), f.heightIn);

  // The S-ramp: height = the turn-in at each station (the web lies flat, so the plan S becomes a rise), from the S start to the bow end, then flat.
  const hasRamp = L.taper.turnIn > 0.01;
  const xR0 = L.taper.x0, xR1 = L.taper.x1, xRe = L.xSideEnd;
  const rampXs = samples(xR0, xRe, 48);
  const rampProfile: Vec2[] = rampXs.map((x) => [uOf(x), RIB_BASE_IN + L.turnIn(x)]); // on a RIB_BASE_IN base: the web's rise is the turn-in above the template (the base plus the cap)
  const rampH = hasRamp ? L.turnIn(xRe) : 0;
  const webTallAtBow = Math.max(...rampXs.map((x) => sideTopAt(L, x) - L.chineBot));
  // The forms are handed: the template is the LEFT web's outline. The right web is its mirror image, glued on the same benches with the template's rear piece
  // turned over along its length (so its bow end lies on the other half of the bench). So nothing under the web is shaped to one hand: the S-ramp's ribs and
  // its plain rectangular cap span the web's full height at the rear (not just the bow end), and the mirror ramp's cap is a plain rectangle too.
  const sCapW = f.heightIn + 2 * CAP_MARGIN_IN;
  const ribs = Math.ceil(f.heightIn / CLEAT_SPACING_IN) + 1;
  const ribPitch = ribs > 1 ? f.heightIn / (ribs - 1) : 0;
  // The MIRROR ramp (second face): the first cure leaves the web with its S, so turned over its bow end hangs `rampH` LOWER than its rear. The mirror ramp is the first one upside down:
  // a plateau `rampH` higher than the bow end under the whole flat part, falling through the S. Its ribs run the full web length, evenly across its cap, the outer ribs under its edges.
  const mCapW = f.heightIn + 2 * MIRROR_CAP_MARGIN_IN;
  const mirrorRibs = Math.ceil((mCapW - RIB_STOCK_IN) / CLEAT_SPACING_IN) + 1;
  const mirrorPitch = mirrorRibs > 1 ? (mCapW - RIB_STOCK_IN) / (mirrorRibs - 1) : 0;
  const mirrorProfile: Vec2[] = rampXs.map((x) => [uOf(x), RIB_BASE_IN + rampH - L.turnIn(x)]);
  const mirrorLen = uOf(xRe);
  const webLowIn = RIB_BASE_IN + TEMPLATE_STOCK_IN; // the web's underside above the bench where the ramp starts (rising ramp) or where it ends (mirror ramp)
  const webHighIn = webLowIn + rampH;
  return {
    web, f, uOf, sheer, gunBot, chineTop, innerChineBot, sheerLen, nCleat, cleatStep, templateH,
    hasRamp, xR0, xR1, xRe, rampXs, rampProfile, rampH, webTallAtBow, sCapW, ribs, ribPitch, mCapW, mirrorRibs, mirrorPitch, mirrorProfile, mirrorLen, webLowIn, webHighIn,
  };
}
export type SideFormGeometry = NonNullable<ReturnType<typeof sideFormGeometry>>;

/**
 * The ribs cut from the rail form's counter-form (D-103): a layer of it is the rail form's S moved out by the rail's thickness, so turned over and cut down it is the S-ramp rib. All lengths along the
 * layer or the web, inches. `fillRear` and `fillTail` are the new blocks that turn the ribs around into the mirror ramp.
 */
export function ribGeometry(L: Layout, g: SideFormGeometry) {
  const xStartF = Math.max(L.xSideStart, L.taper.x0 - RAIL_FORM_LEAD_IN);
  const layerLen = L.railEnd - xStartF; // a layer of the rail form: the lead-in, the S, the tail
  const lead = L.taper.x0 - xStartF; // the flat ahead of the S: cut off a caul layer to make a rib
  const ribLen = layerLen - lead; // the S and the flat after it
  const counterTall = COUNTER_WALL_IN + L.taper.turnIn; // a caul layer at its bow end
  const highFlat = L.railEnd - L.taper.x1; // the level end of a rib: at the bow on the S-ramp, at the rear once it is turned around
  const fillRear = g.uOf(g.xR0) - highFlat; // the new block at the rear of a turned-around rib
  const fillTail = g.mirrorLen - fillRear - ribLen; // the new stick at its bow end
  return { xStartF, layerLen, lead, ribLen, counterTall, highFlat, fillRear, fillTail };
}

function sideFormPlan(parts: Part[], p: Params, L: Layout): Plan | null {
  const g = sideFormGeometry(parts, p, L);
  if (!g) return null;
  const {
    f, uOf, sheer, gunBot, chineTop, innerChineBot, sheerLen, nCleat, cleatStep, templateH,
    hasRamp, xR0, xR1, xRe, rampProfile, rampH, sCapW, ribs, ribPitch, mCapW, mirrorRibs, mirrorPitch, mirrorProfile, mirrorLen, webLowIn, webHighIn,
  } = g;
  const GAP = 1.6;
  const rampBlock = hasRamp ? RIB_BASE_IN + rampH + GAP : 0;
  const mirrorBlock = hasRamp ? RIB_BASE_IN + rampH + GAP : 0;
  const w = f.widthIn, h = templateH + rampBlock + mirrorBlock + 0.8;
  // The LASER pieces (D-86): the web outline with the layout lines scored on it. The web is cut in bands that butt on the bench only if it is wider than the bed (and across the S start when there is a ramp: the
  // rear piece lies under the flat part, the front piece is the ramp's neighbor).
  const uS0 = uOf(xR0);
  const tplLines: Vec2[][] = [sheer, gunBot, [[0, chineTop], [w, chineTop]], [[uOf(L.xSideStart), innerChineBot], [w, innerChineBot]]];
  const tplMarks: Array<{ c: Vec2; dia: number }> = [];
  for (let i = 0; i < nCleat; i++) {
    const { p: q, n } = atArc(sheer, i * cleatStep);
    const nn: Vec2 = n[1] >= 0 ? n : [-n[0], -n[1]];
    const tip: Vec2 = [q[0] + nn[0] * 0.6, q[1] + nn[1] * 0.6];
    tplLines.push([q, tip]);
    tplMarks.push({ c: tip, dia: 0.19 });
  }
  if (hasRamp) for (const x of [xR1, xRe]) tplLines.push([[uOf(x), 0], [uOf(x), templateH]]);
  const tplShape: LaserShape = { ...emptyShape('web-template', 'Web template', f.outer), score: tplLines, marks: tplMarks };
  const rearBands = hasRamp ? fitToBed(clipShape(tplShape, 'u', uS0, 'lo', 'web-template-rear', 'Web template, rear piece')) : [];
  const tplItems: LaserItem[] = hasRamp
    ? [
        ...rearBands.map((shape): LaserItem => ({ shape, qty: 1 })),
        ...fitToBed(clipShape(tplShape, 'u', uS0, 'hi', 'web-template-front', 'Web template, front piece')).map((shape): LaserItem => ({ shape, qty: 1 })),
      ]
    : fitToBed(tplShape).map((shape): LaserItem => ({ shape, qty: 1 }));
  const banded = tplItems.some((it) => /-(lower|upper)$/.test(it.shape.id));
  const tplPieces = tplItems.reduce((n, it) => n + it.qty, 0);
  const dims: FormDim[] = [
    lenDim('web-length', 'Web flat length (development)', f.widthIn),
    lenDim('web-height', 'Web height at the rear', f.heightIn),
    lenDim('sheer-length', 'Sheer line length (cleat line)', sheerLen),
    lenDim('cleat-spacing', 'Cleat spacing along the sheer', cleatStep),
    countDim('cleat-count', 'Cleats on the sheer line', nCleat, 'cleat'),
  ];
  if (hasRamp) dims.push(
    lenDim('ramp-rise', 'S-ramp rise (= the turn-in per side)', rampH),
    lenDim('ramp-length', 'S-ramp length (from the S start to the bow end)', uOf(xRe) - uOf(xR0)),
    lenDim('s-length', 'S (taper) length', uOf(xR1) - uOf(xR0)),
    countDim('ramp-ribs', 'S-ramp ribs (3/4" MDF)', ribs, 'rib'),
    lenDim('rib-base', 'Rib base under the profile (least rib height)', RIB_BASE_IN),
    countDim('mirror-ribs', 'Mirror-ramp ribs (the S-ramp ribs turned end for end, with new end blocks)', mirrorRibs, 'rib'),
    lenDim('mirror-rib-height', 'Mirror-ramp rib height at the rear (falls to the base at the bow end)', RIB_BASE_IN + rampH),
  );
  // ── How to build it ──
  const bandOf = (id: string) => parts.find((x) => x.id === id);
  const bandText = (id: string, fallback: string): string => { const st = bandOf(id)?.stock; return st ? `${frac(st.t)} × ${frac(st.w)}` : fallback; };
  const outChine = bandText('side-L-chine', 'oak strip'), outGun = bandText('side-L-gunwale', 'oak strip');
  const inChine = bandText('side-L-chine-in', 'oak strip'), inGun = bandText('side-L-gunwale-in', 'oak strip');
  const bagsPerBand = Math.ceil(f.widthIn / SANDBAG_SPACING_IN) + 1;
  const EDGE_STOPS = Math.round(f.widthIn / EDGE_STOP_SPACING_IN);
  const sandLb = 2 * bagsPerBand * SANDBAG_LB + (hasRamp ? S_BAGS * S_BAG_LB : 0);
  const rampLen = uOf(xRe) - uOf(xR0);
  const ribTall = RIB_BASE_IN + rampH;
  const capW = sCapW;
  const bandT = bandOf('side-L-chine-in')?.stock?.t;
  const backing = `${frac(innerChineBot)}-wide strip ${bandT ? `${frac(bandT)} thick (a band offcut)` : 'as thick as a band (an offcut)'}`;
  // The ribs come from the rail form's counter-form (the clamping block): its layers have the S of the ramp, turned over and cut down (D-103).
  const railPart = parts.find((x) => x.id === 'rail-L');
  const nLayers = Math.ceil(((railPart?.stock?.w ?? 3) + FORM_OVERHEIGHT_IN) / FORM_LAYER_IN - 1e-9);
  const { layerLen, lead, ribLen, counterTall, highFlat, fillRear, fillTail } = ribGeometry(L, g);
  const fromLayers = hasRamp && !!railPart && COUNTER_WALL_IN > RIB_BASE_IN;
  const ribsOnBench = Math.max(ribs, mirrorRibs);
  const webT = parts.find((x) => x.id === 'side-L-web')?.stock?.t ?? 0.2;
  const capPart = parts.find((x) => x.id === 'side-L-gunwale-cap');
  const capLenRough = capPart?.stock ? capPart.stock.l : f.widthIn;
  const benchW = (hasRamp ? Math.max(f.heightIn, mCapW) : f.heightIn) + 2 * BASE_END_IN;
  const notes = [
    `Lay the web FLAT on the bench on this template: ${inch(f.widthIn)} along the plan curve, ${inch(f.heightIn)} tall at the rear.`,
    `Cleat the sheer line: ${nCleat} cleats ${inch(cleatStep)} apart, on edge, set against the dry web. A straight 1-1/2" strip bent to the sheer pushes sideways about 65 lbf per band at mid-span until the epoxy cures.`,
    hasRamp
      ? `S-ramp (inside faces, first): the bow end of the web rides up it. Rise ${inch(rampH)} (the turn-in per side); the S runs from ${inch(uOf(xR0))} to ${inch(uOf(xR1))} along the web, then level to the bow end of the bands at ${inch(uOf(xRe))}. The web ends at ${inch(f.widthIn)}; its last ${inch(f.widthIn - uOf(xRe))} runs into the bulkhead dado, level. ${ribs} ribs of ${frac(RIB_STOCK_IN)} MDF ${frac(ribPitch)} apart across the web's full ${inch(f.heightIn)} (so the cap also carries the right web, which lies the other way round), capped with a plain 1/4" hardboard rectangle; no rib is lower than ${inch(RIB_BASE_IN)} anywhere, so none ends in a thin sliver to chip or snap.${fromLayers ? ' The ribs are the layers of the rail form\'s counter-form, turned over and cut down.' : ''}`
      : 'No bow turn-in at these params: no ramp is needed.',
    ...(hasRamp ? [`Mirror ramp (outside faces, second): the first cure leaves the web with its S, so turned over its bow end hangs ${inch(rampH)} lower than its rear end and the rising ramp cannot take it. The same bench and the same ribs are rebuilt as the mirror ramp (RECONFIGURE, below): each rib turned end for end, with a new block at each end, under a plain ${inch(mCapW)}-wide cap the full ${inch(mirrorLen)} of the bands. It is ${inch(RIB_BASE_IN + rampH)} tall from the rear end to the S start and falls through the S to ${inch(RIB_BASE_IN)} at the bow end (the lowest profile on this drawing). The web's underside then sits ${inch(webHighIn)} above the bench at the rear and ${inch(webLowIn)} at the bow end.`] : []),
    'Lines on the drawing: sheer (cleat line), gunwale band lower edge, web top, chine band top, inner chine band bottom, web bottom. The template outline is an outside cut; the rib outlines are the profiles to check the ribs cut from the forms against.',
  ];
  const ribChecks = [
    `Check the ribs against each other and against the profile on this drawing: they should agree within 1/16".`,
    `Stand the ribs on edge on the bench, along the web's length, ${frac(ribPitch)} apart center to center across the web's full ${frac(f.heightIn)} at the rear so the cap carries the left web's bow end on one half and the right web's on the other; the low ends butt the template at the S start.`,
    'Fix each rib with two glue blocks (3/4" × 3/4" × 3"), screwed to the bench and the rib, one each side.',
    `Before the cap goes on: lay a dry web on the ribs, both ways round (the left web and the right web's outline), mark where its top edge crosses the ribs, and glue a 3/4" × 3/4" × 3" block against the side of a rib, flush with the rib tops, wherever a cleat will stand with no rib under it.`,
    `Cap: ${frac(TEMPLATE_STOCK_IN)} hardboard ${frac(rampLen + (f.widthIn - uOf(xRe)) + CAP_PAST_BOW_IN)} × ${frac(capW)}, a plain rectangle centered on the ribs, running ${frac(CAP_PAST_BOW_IN)} past the web's bow end (the end stop stands there), glued and bradded to the rib tops. Tape it.`,
  ];
  const build: FormBuildStep[] = [
    { step: `BENCH TOP: ONE flat sheet of 3/4" plywood or MDF at least ${frac(f.widthIn + 2 * BASE_END_IN)} × ${frac(benchW)} (the web is ${frac(f.widthIn)} × ${frac(f.heightIn)}). It is sacrificial: the cleats and ribs are screwed into it.${hasRamp ? ' The same bench is rebuilt as the mirror ramp for the outside faces (RECONFIGURE, below): there is no second bench.' : ''}` },
    {
      step: `TEMPLATE: the web's flat outline (the outer line of this drawing). The laser cuts it in ${frac(TEMPLATE_STOCK_IN)} plywood as ${tplPieces} pieces${hasRamp ? `: the rear piece, which lies under the flat part of the web, and the front piece (kept only to mark the web). A ${frac(RIB_BASE_IN)} MDF or plywood layer goes under the rear piece, so the template is ${frac(webLowIn)} thick, level with the ramp cap's low end` : ''}. ${banded ? `The web is ${frac(f.heightIn)} tall at the rear, wider than the bed, so the file cuts it in bands.` : `The web is ${frac(f.heightIn)} tall at the rear; it fits the laser bed.`}`,
      sub: [
        'The laser scores the sheer (cleat line), the gunwale band lower edge, the chine band top, the inner chine band bottom, the S end, the bow end of the bands and a tick for each cleat.',
        ...(hasRamp ? [
          `The file cuts it square at the "S starts" line, ${frac(uS0)} from the rear end. The rear piece lies under the flat part of the web; the ramp takes the front piece's place.`,
          `Under layer, in three short steps. First cut a ${frac(RIB_BASE_IN)} MDF blank ${roughFrac(uS0 + 0.5)} × ${roughFrac(f.heightIn + 0.5)}, 1/4" bigger than the rear piece on every side.`,
          `Glue the rear piece${banded ? 's' : ''} on top of the blank${banded ? ', butted tight and matching the scored lines across the seam' : ''}, with brads in the waste, and let it dry. Then clamp the blank down and flush-trim it to the laser piece, all four edges, with a handheld router and a pattern bit whose cutter is at least ${frac(RIB_BASE_IN)} long, its bearing riding the laser piece.`,
          `The template is now one ${frac(webLowIn)} piece (${frac(RIB_BASE_IN)} + ${frac(TEMPLATE_STOCK_IN)}), level with the ramp cap's low end, so the web runs onto the ramp with no step.`,
        ] : []),
        `Screw the template down with ${hasRamp ? '#8 × 1-1/2" flat-heads about every 12", heads flush (the template is 1" thick)' : '#8 × 3/4" flat-heads about every 12", heads flush'}.`,
        'Tape: packing tape over the template wherever a band lies (the epoxy squeezes out at the band edges).',
      ],
    },
    ...(hasRamp ? [{
      step: fromLayers
        ? `S-RAMP (inside faces, first): make ${ribs} ribs from the counter-form of the rail form (the clamping block), and stand them under a cap: ${frac(ribLen)} long, ${frac(RIB_BASE_IN)} tall at the low (rear) end and ${frac(ribTall)} at the high (bow) end.`
        : `S-RAMP (inside faces, first): cut ${ribs} ribs from ${frac(RIB_STOCK_IN)} MDF to the first rib profile at the bottom of this drawing: ${frac(rampLen)} long, ${frac(RIB_BASE_IN)} tall at the low (rear) end and ${frac(ribTall)} at the high (bow) end.`,
      sub: [
        ...(fromLayers ? [
          `Take the counter-form apart: it is ${nLayers} layers of ${frac(FORM_LAYER_IN)} MDF, each ${frac(layerLen)} long and ${frac(COUNTER_WALL_IN)} tall at one end, ${frac(counterTall)} at the other. Its curved face is the same S as this ramp, so each layer becomes a rib. The rail form's own layers are not needed.`,
          `Turn each layer over, curved face up and straight back edge down. The end that is ${frac(COUNTER_WALL_IN)} tall is the rear; the end that is ${frac(counterTall)} tall is the bow.`,
          `Square-cut ${frac(lead)} off the rear end: the S starts at that line.`,
          `Rip ${frac(COUNTER_WALL_IN - RIB_BASE_IN)} off the straight back edge, on the bandsaw against its fence or on the table saw with the straight edge against the fence and a push stick (the strip between the fence and the blade is the waste: never reach between them).`,
          `The rib is now ${frac(RIB_BASE_IN)} tall at the S start and ${frac(ribTall)} at the bow end, ${frac(ribLen)} long. The S is ${frac(Math.abs(rampLen - ribLen))} longer on the web than on the form; the cap overhangs the difference.`,
          'The curved face is the rib\'s top, so scrape off the tape and glue squeeze-out and sand it fair: the cap rests on it.',
          ...(nLayers < ribsOnBench ? [`The counter-form has ${nLayers} layers and the forms need ${ribsOnBench} ribs: cut the other ${ribsOnBench - nLayers} from ${frac(RIB_STOCK_IN)} MDF, tracing a finished rib (bandsaw outside the line, then sand to it).`] : []),
        ] : [
          `Bandsaw each rib from ${frac(RIB_STOCK_IN)} MDF to the profile at the bottom of this drawing (print it full size and trace it), ${frac(rampLen)} long.`,
        ]),
        ...ribChecks,
      ],
    }] : []),
    ...(capPart ? [{
      step: `CAP STRIPS: two oak strips, ${frac(capPart.stock?.t ?? 0.125)} thick and as wide as the web is thick, as long as the gunwale bands (about ${roughFrac(capLenRough)}). They are made now, glued in with the outer bands in the second cure, and are the gauge for the cleats then.`,
      sub: [
        `Plane an offcut of 4/4 oak to the web's thickness: measure the web sheet with calipers (about ${frac(webT)}), and plane to that, a dry slip fit between the two gunwale bands later. Then rip ${frac(capPart.stock?.t ?? 0.125)} strips from it, grain along the length.`,
        'Dry-fit each full length against a dry web: it bends by hand to the sheer and the S.',
        `Where they go: in the ${frac(capPart.stock?.t ?? 0.125)} gap between the web's top edge and the cleats, lying on the inner gunwale band's overhang (the inner band stands ${frac(capPart.stock?.t ?? 0.125)} past the web's edge and is already cured), as tall as the web is thick. They are used in the second cure only.`,
      ],
    }] : []),
    {
      step: `CLEATS on the sheer line: ${nCleat} blocks of 3/4" plywood or oak, 3/4" × ${frac(CLEAT_TALL_IN)} × 3" long, about ${frac(cleatStep)} apart along the sheer (the ticks on the template, numbered 1 to ${nCleat} on this drawing). The same blocks are moved when the web or the set-up changes.`,
      sub: [
        `Stand each on edge, ${frac(CLEAT_TALL_IN)} tall, so the band cannot ride over it, even where the web is up on a ramp. No spacers.`,
        `Set them against a dry web, not against the scored line: lay the web on (on a ramp, hold it down with the bags of sand used for gluing), hold a 1/8" hardboard scrap in the gap against its top edge (the gunwale bands stand 1/8" above the web)${capPart ? '; for the outside faces use a cap strip in the gap instead, lying on the inner band\'s overhang' : ''}, and screw each cleat against it: two #8 × 2-1/2" screws into the bench beside the template (a 3" would come out its underside), or, where the web is on a ramp, two #8 × 3" down through the cap into the rib or block under it, piloted 1/8" (MDF edges split).`,
        ...(hasRamp ? ['On the S-ramp the dry web lies inside face up; on the mirror ramp, outside face up (turned over along its length).'] : []),
        `END STOPS, 4 more blocks the same size: cut each gunwale band ${frac(p.gunwaleEndLongIn)} long at each end of the web, and screw a block against the band's lower edge just past each end of the web (at the bow end, on the cap). The band is sawn to the sheer, so it lies against the cleats; the stops keep it from sliding along them.`,
        `EDGE STOPS, ${EDGE_STOPS} more blocks: screw them against the web's straight bottom edge about every 12" along it. They fix the web across the form, and in the second cure the outer chine band is pushed against them, so it ends flush with the web (it is the face that sits on the rail).`,
        'Cover the cleat and stop faces with packing tape.',
      ],
    },
    ...(hasRamp ? [{
      step: 'THE SECOND WEB (the right web, on each set-up): the forms are set for the left side; the right side is its mirror image. Nothing under the web moves; only the template\'s rear piece and the cleats and stops change hands.',
      sub: [
        'On the S-ramp: when the left web comes off, unscrew the template\'s rear piece (the laser piece and the 3/4" layer under it, one 1" piece), turn it over along its length in the same place (rear end still at the rear, its S-start end still against the ramp, its straight bottom edge now along the far side) and screw it back: it is now the right web\'s outline.',
        'Set the cleats, end stops and edge stops again against the dry right web, inside face up.',
        'The scored lines are now face down: pencil the band lines on the new top face from this drawing.',
        'On the mirror ramp (no template): when the left web comes off, set the cleats, end stops and edge stops again against the dry right web, outside face up. The wide cap carries a cleat on either side.',
      ],
    }] : []),
    {
      step: `GLUE-UP, one face per cure, held down with bags of sand: no clamp can get a jaw under a web lying on the template. The order is: the left web's inside face, the right web's inside face, RECONFIGURE, the left web's outside face, the right web's outside face.`,
      sub: [
        `Inside face${hasRamp ? ', on the S-ramp' : ''}: lay the web on the template INSIDE face up${hasRamp ? ' (the ramp lifts the bow end toward the inside, which is the turn-in)' : ''}, its top edge 1/8" off the cleats (the hardboard scrap in the gap as a gauge), and epoxy the inner chine band (${inChine}) and the inner gunwale band (${inGun}) to it, the gunwale band tight against the cleats. Leave the deck gap: the inner chine band stops short of the web bottom.`,
        `A sheet of plastic (a cut-open trash bag) over the wet bands, then a ${SANDBAG_LB} lb bag of sand about every ${frac(SANDBAG_SPACING_IN)} along each band (${2 * bagsPerBand} bags).`,
        ...(hasRamp ? [`Lay ${S_BAGS} bags of ${S_BAG_LB} lb across the web on the S: two where it starts to rise, two on the level bow end. The web must lie hard on the ramp from the S start to the bow end: check from the side with a flashlight.`] : []),
        `Bags: play sand in doubled freezer bags, about ${sandLb} lb in all.`,
        `No spring-back allowance: the cleats hold the sheer${hasRamp ? ' and the ramp holds the S' : ''} until the epoxy cures (24 h). Off the form the side springs back a little; the frame pulls it home at the dry fit.`,
        hasRamp
          ? `Outside face, on the reconfigured bench: turn the web over along its length onto the MIRROR ramp (never the S-ramp: the cured web would have to bend back ${frac(2 * rampH)}; this is the one place the form text says so), rear end still at the rear, outside face up. ${capPart ? `Lay a cap strip in the gap along its top edge, resting on the inner gunwale band's overhang, and set the cleats against it; bed it in thickened epoxy along the web's edge and on the overhang, and glue the outer gunwale band, which overhangs it by ${frac(capPart.stock?.t ?? 0.125)}, down onto it. The strip ends flush with the web's faces and the band's edge, so no plywood edge shows.` : `Its top edge goes 1/8" off this bench's cleats.`} Lay a ${backing} on the cap under the web's bottom edge, where the inner chine band stops short, so the outer chine band has something under it. Glue the outer chine band (${outChine}) and the outer gunwale band (${outGun}) the same way, bags along the bands only (the web keeps its S now). Two cures per side.`
          : `Outside face: turn the web over onto the same template and glue the outer chine band (${outChine}) and the outer gunwale band (${outGun}) the same way, with a ${backing} under the web's bottom edge. Two cures per side.`,
        hasRamp ? 'Then the right web, on the same set-up: turn the template\'s rear piece over for the inside face, or re-set the cleats for the outside face, as under THE SECOND WEB.' : 'Build the right side the same way, the template turned over.',
      ],
    },
    ...(hasRamp ? [{
      step: `RECONFIGURE (once both inside faces are cured): turn the S-ramp into the MIRROR ramp for the outside faces. The same bench top and the same ribs are used again.`,
      sub: [
        `Take off the template (unscrew it: one ${frac(webLowIn)} piece), the S-ramp cap, the glue blocks, the cleats and the stops. The webs are off the bench.`,
        `Turn each rib end for end: its ${frac(highFlat)} level end goes to the rear, and the S now falls toward the bow end.`,
        `Add two new blocks of ${frac(RIB_STOCK_IN)} MDF to each rib: at the rear, a block ${frac(fillRear)} long and ${frac(ribTall)} tall, its top level with the rib's; at the bow end, a stick ${frac(fillTail)} long and ${frac(RIB_BASE_IN)} tall. Butt each to the rib's end and tie the joint with a 3/4" × 3/4" × 3" glue block on one side. Lay a straightedge along the tops from the rear end to the S: it must touch all along the flat part.`,
        `Stand ${mirrorRibs} ribs on edge on the bench, about ${frac(mirrorPitch)} apart center to center, the outer ribs under the cap's edges, each fixed with two glue blocks as before.${ribsOnBench > ribs && mirrorRibs > ribs ? ` (That is ${mirrorRibs - ribs} more than the S-ramp took: make them the same way.)` : ''}`,
        `Before the cap goes on: lay a dry web on the ribs, both ways round, mark where its top edge crosses the ribs, and glue a 3/4" × 3/4" × 3" block against the side of a rib, flush with the rib tops, wherever a cleat will stand with no rib under it.`,
        `Cap: ${frac(TEMPLATE_STOCK_IN)} hardboard ${frac(mirrorLen + (f.widthIn - uOf(xRe)) + CAP_PAST_BOW_IN)} × ${frac(mCapW)}, a plain rectangle, from the rear end to ${frac(CAP_PAST_BOW_IN)} past the web's bow end, ${frac(MIRROR_CAP_MARGIN_IN)} wider than the web each side, so a cleat can stand on it along either side's sheer. Glue and brad it to the rib tops. Tape it. The web's underside now sits ${frac(webHighIn)} above the bench at the rear and ${frac(webLowIn)} at the bow end.`,
        'Prove it with the test web, turned over, outside face up: it must lie down on the cap with no step at the start of the S. Then set the cleats and stops against the dry web, as for the first set-up.',
      ],
    }] : []),
  ];
  // ── Shopping list (the same numbers as the steps above) ──
  const edgeStops = EDGE_STOPS;
  const blocks = nCleat + 4 + edgeStops; // cleats, end stops and edge stops, all 3/4" × 2" × 3", moved from one set-up to the next
  const nBags = 2 * bagsPerBand + (hasRamp ? S_BAGS : 0);
  const capLen = rampLen + (f.widthIn - uOf(xRe)) + CAP_PAST_BOW_IN, mirrorCapLen = mirrorLen + (f.widthIn - uOf(xRe)) + CAP_PAST_BOW_IN;
  const materials: string[] = [
    `3/4" plywood or MDF: 1 bench top, ${roughFrac(f.widthIn + 2 * BASE_END_IN)} × ${roughFrac(benchW)}`,
    `${TEMPLATE_PLY}: the web template, ${tplPieces} laser pieces: the web outline, ${roughFrac(f.widthIn)} × ${roughFrac(f.heightIn)}${hasRamp ? `, cut square at the S start (a rear and a front piece)` : ''}`,
    ...(hasRamp ? [`${frac(RIB_BASE_IN)} MDF or plywood: the template's under layer, 1 blank ${roughFrac(uS0 + 0.5)} × ${roughFrac(f.heightIn + 0.5)}, trimmed to the rear piece`] : []),
    ...(hasRamp ? [
      fromLayers
        ? `The ribs: the ${nLayers} layers of the rail form's counter-form (${frac(FORM_LAYER_IN)} MDF, each ${roughFrac(layerLen)} × ${roughFrac(counterTall)}), cut down: no new MDF${nLayers < ribsOnBench ? `, except ${ribsOnBench - nLayers} more ribs, each ${roughFrac(rampLen)} × ${roughFrac(ribTall)}` : ''}`
        : `3/4" MDF: ${ribs} ribs, each ${roughFrac(rampLen)} × ${roughFrac(ribTall)}`,
      `3/4" MDF: for the mirror ramp, ${mirrorRibs} rear blocks, each ${roughFrac(fillRear)} × ${roughFrac(ribTall)}, and ${mirrorRibs} bow sticks, each ${roughFrac(fillTail)} × 3/4"`,
      'a pattern (flush-trim) router bit with a cutter at least 3/4" long, for the template\'s under layer',
      `${frac(TEMPLATE_STOCK_IN)} hardboard: 2 ramp caps, ${roughFrac(capLen)} × ${roughFrac(capW)} for the S-ramp and ${roughFrac(mirrorCapLen)} × ${roughFrac(mCapW)} for the mirror ramp`,
    ] : []),
    ...(capPart ? [`oak: 2 cap strips, ${frac(capPart.stock?.t ?? 0.125)} × ${frac(webT)} × about ${roughFrac(capLenRough)}, from a 4/4 offcut (cut list)`] : []),
    '1/8" hardboard: one scrap, to gauge the cleats against the web\'s top edge',
    `${blocks} blocks, 3/4" × ${frac(CLEAT_TALL_IN)} × 3", plywood or oak offcuts: ${nCleat} cleats, 4 end stops and ${edgeStops} edge stops`,
    ...(hasRamp ? [`${2 * (ribs + mirrorRibs)} glue blocks, 3/4" × 3/4" × 3", offcuts (two a rib on each set-up, and one over each joint of a new block), and a few more where a cleat has no rib under it`] : []),
    `#8 × ${hasRamp ? '1-1/2"' : '3/4"'} flat-head screws for the template, about ${up5(Math.ceil(2 * (f.widthIn + f.heightIn) / TEMPLATE_SCREW_SPACING_IN))}`,
    `#8 screws for the ${blocks} blocks, 2 each: ${2 * blocks} in all, 2-1/2" long (3" where a block stands on a ramp cap); more for the glue blocks`,
    ...(hasRamp ? ['brads and wood glue, for the ramp caps and the template\'s under layer'] : []),
    'packing tape, a roll or two: over the template, the caps, and the cleat and stop faces',
    'plastic sheeting (a cut-open trash bag), to cover the wet bands',
    `play sand, about ${sandLb} lb, in ${nBags} bags (${2 * nBags} freezer bags, doubled)`,
  ];
  const sketch: Sketch | undefined = hasRamp && ribs > 1 ? {
    w: (capW + 6) * 0.5, h: (RIB_BASE_IN + rampH + 2.2) * 0.5, title: 'S-ramp, section across it at the bow end (not to scale)',
    draw: (at, sheet) => {
      const k = 0.5, paths: string[] = [], labels: string[] = [];
      const top = RIB_BASE_IN + rampH;
      paths.push(skLine(at, k, sheet, [-0.5, 0], [capW + 0.5, 0]));
      for (let i = 0; i < ribs; i++) { const x = 0.5 + i * ribPitch; paths.push(skRect(at, k, sheet, x, 0, RIB_STOCK_IN, top), skRect(at, k, sheet, x - 0.75, 0, 0.75, 0.75, true)); }
      paths.push(skRect(at, k, sheet, 0, top, capW, TEMPLATE_STOCK_IN));
      paths.push(skRect(at, k, sheet, 0.3, top + TEMPLATE_STOCK_IN, capW - 0.6, 0.16, true));
      for (const [pt, tx, t] of [[[capW, 0], [capW + 0.8, -0.1], 'bench top'], [[0.5 + RIB_STOCK_IN / 2, top / 2], [capW + 0.8, top / 2 - 0.4], `${ribs} ribs, ${frac(RIB_STOCK_IN)} MDF, ${frac(ribPitch)} apart`], [[capW - 0.2, top + 0.1], [capW + 0.8, top + 0.1], `cap, ${frac(TEMPLATE_STOCK_IN)} hardboard, taped`], [[capW - 0.5, top + 0.35], [capW + 0.8, top + 0.75], 'web + bands on the cap'], [[0.5 - 0.4, 0.4], [-0.5, -0.9], 'glue blocks']] as Array<[Vec2, Vec2, string]>) {
        const l = skLabel(at, k, sheet, pt, tx, t); paths.push(l.path); labels.push(l.label);
      }
      return { paths: paths.join(''), labels: labels.join('') };
    },
  } : undefined;
  return {
    id: 'side-form', title: 'Sandwich side: cleat-line template and S-ramp', w, h, dims, notes, build, materials, ...(sketch ? { sketch } : {}),
    laser: [
      {
        id: 'side-template', title: 'Sandwich side: web template', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN, items: tplItems,
        notes: [
          `The web is ${inch(f.widthIn)} × ${inch(f.heightIn)}; the bed is ${inch(LASER_MAX_WIDTH_IN)} wide.${banded ? ' The template is cut in bands that butt on the bench.' : ''}${hasRamp ? ' It is cut in a rear piece and a front piece, square at the S start.' : ''}`,
          'Score lines: sheer (cleat line), gunwale band lower edge, chine band top, inner chine band bottom, S end, bow end of the bands; a tick and circle for each cleat, from the rear to the bow.',
          `The ramp caps and the mirror-ramp cap are plain rectangles from the drawing: saw them. ${hasRamp ? `The rear piece is glued to a ${inch(RIB_BASE_IN)} MDF or plywood blank and the blank flush-trimmed to it. ` : ''}The ribs are cut down from the layers of the rail form's counter-form: no pattern.`,
        ],
      },
    ],
    subtitle: [`Web ${inch(f.widthIn)} × ${inch(f.heightIn)}; ${nCleat} cleats ${inch(cleatStep)} apart; ${hasRamp ? `S-ramp rise ${inch(rampH)}, with a mirror ramp for the second face` : 'no ramp'}.`],
    draw: (place) => {
      const v0 = rampBlock + mirrorBlock; // the template sits above the ramp drawings
      const T: Xf = ([u, v]) => place([u, v + v0]);
      const out: string[] = [];
      out.push(`<g id="template">${outsideCut(f.outer, T, TEMPLATE_STOCK_IN, 'web flat outline (template)')}</g>`);
      const g: string[] = [];
      g.push(guideEl(polyD(sheer, T, false), { label: 'sheer line (cleat line)' }), guideEl(polyD(gunBot, T, false), { dashed: true, label: 'gunwale band lower edge' }));
      g.push(guideEl(polyD([[0, chineTop], [w, chineTop]], T, false), { dashed: true, label: 'chine band top' }), guideEl(polyD([[uOf(L.xSideStart), innerChineBot], [w, innerChineBot]], T, false), { dashed: true, label: 'inner chine band bottom' }));
      g.push(label(T, [w * 0.5, sheer[Math.floor(sheer.length / 2)][1] + 0.35], 'SHEER LINE (cleat line)', 0.2, 'middle'));
      for (let i = 0; i < nCleat; i++) {
        const { p: q, n } = atArc(sheer, i * cleatStep);
        const nn: Vec2 = n[1] >= 0 ? n : [-n[0], -n[1]];
        const tip: Vec2 = [q[0] + nn[0] * 0.6, q[1] + nn[1] * 0.6];
        g.push(guideEl(polyD([q, tip], T, false)), guideEl(circleD(tip, 0.19, T)), label(T, [tip[0], tip[1] + 0.25], String(i + 1), 0.13, 'middle'));
      }
      if (hasRamp) {
        for (const [x, t] of [[xR0, 'S starts'], [xR1, 'S ends'], [xRe, `bands end; web ends ${inch(f.widthIn)}`]] as const) {
          g.push(guideEl(polyD([[uOf(x), -v0 + GAP * 0.4], [uOf(x), templateH]], T, false), { dashed: true }), label(T, [uOf(x) + 0.1, templateH + 0.3], `${t} (${inch(uOf(x))})`, 0.15));
        }
      }
      g.push(dimTo(T, [0, 0], [w, 0], `web length ${inch(f.widthIn)}`, -0.7));
      g.push(dimTo(T, [0, 0], [0, f.heightIn], `${inch(f.heightIn)}`, 0.7));
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`);
      if (hasRamp) {
        const R: Xf = ([u, v]) => place([u, v + mirrorBlock]);
        const poly: Vec2[] = [[uOf(xR0), 0], ...rampProfile, [uOf(xRe), 0]]; // flat bottom; the least thickness is RIB_BASE_IN (the profile starts on it)
        out.push(`<g id="ramp">${outsideCut(poly, R, RIB_STOCK_IN, 'S-ramp rib profile (first face)')}</g>`);
        out.push(`<g id="rampdims" ${ANNOTATION_ATTRS}>${dimTo(R, [uOf(xRe), RIB_BASE_IN], [uOf(xRe), RIB_BASE_IN + rampH], `rise ${inch(rampH)} above the ${inch(RIB_BASE_IN)} base`, -0.7)}${dimTo(R, [uOf(xR0), 0], [uOf(xRe), 0], `ramp length ${inch(uOf(xRe) - uOf(xR0))}`, -0.6)}${dimTo(R, [uOf(xR0), 0], [uOf(xR1), 0], `S ${inch(uOf(xR1) - uOf(xR0))}`, -1.2)}${label(R, [uOf(xR0), RIB_BASE_IN + rampH + 0.4], `S-RAMP rib profile, first face (cut ${ribs} from ${frac(RIB_STOCK_IN)} MDF); rise = turn-in per side on a ${inch(RIB_BASE_IN)} base`, 0.2)}</g>`);
        const M: Xf = ([u, v]) => place([u, v]);
        const mpoly: Vec2[] = [[0, 0], [0, RIB_BASE_IN + rampH], ...mirrorProfile, [uOf(xRe), 0]];
        out.push(`<g id="mirrorramp">${outsideCut(mpoly, M, RIB_STOCK_IN, 'mirror-ramp rib profile (second face)')}</g>`);
        out.push(`<g id="mirrordims" ${ANNOTATION_ATTRS}>${dimTo(M, [0, 0], [0, RIB_BASE_IN + rampH], `${inch(RIB_BASE_IN + rampH)} at the rear`, 0.7)}${dimTo(M, [uOf(xRe), 0], [uOf(xRe), RIB_BASE_IN], `${inch(RIB_BASE_IN)} at the bow end`, -0.7)}${dimTo(M, [0, 0], [uOf(xRe), 0], `rib length ${inch(mirrorLen)}`, -0.6)}${label(M, [0, RIB_BASE_IN + rampH + 0.4], `MIRROR-RAMP rib profile, second face (cut ${mirrorRibs} from ${frac(RIB_STOCK_IN)} MDF): the S-ramp upside down`, 0.2)}</g>`);
      }
      return out.join('');
    },
  };
}

// ── (b) The rail bending form ──
function railFormPlan(parts: Part[], p: Params, L: Layout): Plan | null {
  const rail = parts.find((x) => x.id === 'rail-L');
  if (!rail || rail.geometry.type !== 'mesh' || !rail.geometry.profile) return null;
  const t = rail.geometry.thickness ?? 0;
  const plies = rail.plies ?? 1;
  const strip = t / plies;
  const xEnd = L.railEnd;
  const xStart = Math.max(L.xSideStart, L.taper.x0 - RAIL_FORM_LEAD_IN);
  const xsF = samples(xStart, xEnd, Math.max(8, Math.ceil((xEnd - xStart) / 1)));
  // The outer (hull-outside) face of the rail is the hull's outer plan curve: the chine, gunwale and rail outer faces are one curve (frame.ts, layout.ts).
  const yOut = (x: number): number => outerHalfWidth(L, x);
  const yMin = Math.min(...xsF.map(yOut));
  const face: Vec2[] = xsF.map((x) => [x - xStart, yOut(x) - yMin + FORM_DEPTH_IN]);
  const turn = L.taper.turnIn;
  const lengthIn = xEnd - xStart;
  const body: Vec2[] = [[0, 0], [lengthIn, 0], ...[...face].reverse()];
  const clamps = Math.ceil((xEnd - L.taper.x0) / CLEAT_SPACING_IN) + 1;
  // The COUNTER-FORM (clamping block, D-86): the reverse image of the form. Its face is the form face moved out along the normal by the thickness of the glued strips, so the pack lies in a
  // channel of exactly its own thickness; its back is straight and parallel to the form's back, so every clamp is square to both backs and presses straight across, wherever it stands.
  const pack = plies * strip;
  const inner: Vec2[] = face.map((q, i) => {
    const a = face[Math.max(0, i - 1)], b = face[Math.min(face.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1;
    return [q[0] - (dy / l) * (pack + COUNTER_CLEARANCE_IN), q[1] + (dx / l) * (pack + COUNTER_CLEARANCE_IN)] as Vec2; // the left normal (up, away from the body)
  });
  const vTop = Math.max(...inner.map((q) => q[1])) + COUNTER_WALL_IN;
  const counter: Vec2[] = [...inner, [inner[inner.length - 1][0], vTop], [inner[0][0], vTop]];
  const counterGap = 2.2;
  const [sb0, sb1] = SPRINGBACK_RANGE;
  const dims: FormDim[] = [
    lenDim('form-length', 'Form length', lengthIn),
    lenDim('turn-in', 'Turn-in per side (offset at the bow)', turn),
    lenDim('strip', `Strip thickness (${plies} per rail)`, strip),
    lenDim('min-radius', 'Tightest plan radius', L.taper.minRadiusIn),
    lenDim('springback-low', 'Spring-back allowance, low end (noted, not applied)', turn * sb0),
    lenDim('springback-high', 'Spring-back allowance, high end (noted, not applied)', turn * sb1),
    countDim('clamps', 'Clamp stations', clamps, 'clamp station'),
    lenDim('counter-width', 'Counter-form width (form back to its straight clamping back)', vTop),
    lenDim('counter-wall', 'Counter-form wall behind the face (least)', COUNTER_WALL_IN),
  ];
  const formH = face.reduce((m, q) => Math.max(m, q[1]), 0) + 1.5;
  const w = lengthIn, h = formH + counterGap + vTop + 0.4;
  const stationXs: number[] = [L.taper.x0, L.taper.x1, ...Array.from({ length: clamps }, (_, i) => Math.min(xEnd, L.taper.x0 + i * ((xEnd - L.taper.x0) / Math.max(1, clamps - 1))))];
  const stations: number[] = [];
  for (let s = 0; s <= lengthIn + 1e-9; s += OFFSET_STEP_IN * 2) stations.push(s);
  const tableText = stations.filter((s) => xStart + s >= L.taper.x0 - 1e-6 && xStart + s <= L.taper.x1 + OFFSET_STEP_IN * 2).map((s) => `${frac(s)}: ${frac(yOut(xStart) - yOut(xStart + s))}`).join(';  ');
  const notes = [
    `Form face = the rails' outer face (the chine, gunwale and rail outer faces are one curve). One form serves both rails; bend the second one the other way up. Each rail is ${plies} strips, ${inch(strip)} × ${inch(rail.stock?.w ?? 0)}, glued face to face with all ${clamps} clamp stations (${frac(CLEAT_SPACING_IN)} apart) loaded.`,
    `The counter-form below the form is its reverse image: its face is the form face moved out ${inch(pack + COUNTER_CLEARANCE_IN)} (the ${plies} strips glued together plus tape and glue line), its back is straight. The clamps close the form back on the counter-form back, both straight and parallel, so every clamp presses square across instead of at an angle to the curve.`,
    `Spring-back is not built in: thin dry strips spring back about ${Math.round(sb0 * 100)}% to ${Math.round(sb1 * 100)}% of the turn-in (${inch(turn * sb0)} to ${inch(turn * sb1)} at the bow). Bend a dry strip first and, if it opens, shim the form face out by that much. Once glued, the rail holds its shape.`,
    `Tightest plan radius ${inch(L.taper.minRadiusIn)} on a ${inch(strip)} strip (radius ÷ thickness = ${fmt(Math.round(L.taper.minRadiusIn / Math.max(strip, 1e-6)))}). The S runs from ${inch(L.taper.x0)} to ${inch(L.taper.x1)}, parallel to the bulkhead after that. The rail is ${inch(xEnd - Math.min(...rail.geometry.profile.map((q) => q[0])))} long and only the last ${inch(xEnd - L.taper.x0)} is curved. Offsets from the straight line behind the S (station from the form start : offset): ${tableText}.`,
  ];
  // ── How to build it ──
  const railW = rail.stock?.w ?? 3;
  const nLayers = Math.ceil((railW + FORM_OVERHEIGHT_IN) / FORM_LAYER_IN - 1e-9);
  const stackH = nLayers * FORM_LAYER_IN;
  const deepest = FORM_DEPTH_IN + turn;
  const baseL = lengthIn + 2 * BASE_END_IN, baseW = deepest + BASE_FRONT_IN;
  const curved = xEnd - L.taper.x0;
  // The strip length is the cut list's (rough, rounded up to 1/8); what hangs off the rear of the form is what is left after the form's own length.
  const stripCut = cutListFor(parts, p).cuts.find((c) => c.piece === 'strip' && c.ids.includes(rail.id));
  const stripL = stripCut?.rough.l ?? rail.rough?.l ?? rail.stock?.l ?? lengthIn;
  // The strips stand RAIL_BOW_EXTRA_IN past the form's bow end; what is left of them hangs off the form's rear end (measured along the face, which is the rail's length).
  const faceArc = face.slice(1).reduce((a, q, i) => a + Math.hypot(q[0] - face[i][0], q[1] - face[i][1]), 0);
  const hang = Math.max(0, stripL - RAIL_BOW_EXTRA_IN - faceArc);
  const stripW = stripCut?.rough.w ?? railW;
  const bowStraight = xEnd - L.taper.x1;
  const h60 = Math.ceil(RAIL_CLAMP_H_70F * epoxyTimeFactor(60));
  dims.push(lenDim('bow-extra', 'Strips stand past the form\'s bow end', RAIL_BOW_EXTRA_IN), lenDim('overhang', 'Strip overhang off the form\'s rear end', hang));
  const clampCap = Math.ceil((vTop + 2) / 6) * 6;
  const build: FormBuildStep[] = [
    {
      step: `PATTERNS (laser): two ${frac(TEMPLATE_STOCK_IN)} plywood patterns from the laser file for this drawing, the FORM (${frac(lengthIn)} × ${frac(deepest)}, the outline above) and the COUNTER-FORM (${frac(lengthIn)} × ${frac(vTop - Math.min(...inner.map((q) => q[1])))}, the outline below).`,
      sub: [
        `Each carries scored tick marks at the S start, the S end and the ${clamps} clamp stations, so the clamps land in the same places on both.`,
        `Check each against the drawing (or the tiled print) before using it: every bump in a pattern prints into every layer and then into the rail.`,
      ],
    },
    {
      step: `LAYERS: the form is a stack of ${nLayers} layers of ${frac(FORM_LAYER_IN)} MDF, ${frac(stackH)} tall: ${frac(stackH - stripW)} taller than the ${frac(stripW)} strips, so they never ride over it. The counter-form is a second stack of ${nLayers}, the same height.`,
      sub: [
        `Each layer: bandsaw it 1/16" proud of the pattern, stick the pattern on with double-sided tape and flush-trim with a pattern bit. The form layers follow the FORM pattern, the counter-form layers the COUNTER-FORM pattern.`,
        `Glue and screw each stack together, edges flush, and fair its face to the line with a long sanding block.`,
      ],
    },
    { step: `BASE: 3/4" plywood ${frac(baseL)} × ${frac(baseW)}. Screw the form stack to it from below (#8 × 1-5/8" every ${frac(STACK_SCREW_IN)}), its straight back on the base's back edge and ${frac(BASE_END_IN)} in from each end. That leaves ${frac(BASE_FRONT_IN)} of base in front of the deepest part of the face for the strips and the counter-form. The counter-form stands loose on the base, held from walking by a stop block at each end (COUNTER-FORM, below).` },
    {
      step: `STRAIGHT RUN: a fence that holds the strips' rear overhang straight, level with the base.`,
      sub: [
        `Make a ${frac(FORM_BASE_IN)} plywood strip, about ${frac(Math.ceil(hang))} long and as wide as the base, and a straight 3/4" × ${frac(stackH)} fence about ${frac(Math.ceil(hang) + BASE_END_IN)} long.`,
        'Screw the fence to the strip from below, in line with the lead-in face; then screw the strip to the bench against the base\'s rear end.',
        `When gluing, set each rail's strips with their bow ends about ${frac(RAIL_BOW_EXTRA_IN)} past the form's bow end (the last ${frac(bowStraight)} of the form face is straight, so the rail keeps its trim allowance); about ${frac(hang)} of each strip hangs off the form's rear end, onto the fence.`,
        `For reference: the S is ${frac(curved - bowStraight)} long, with ${frac(RAIL_FORM_LEAD_IN)} of straight lead-in behind it.`,
      ],
    },
    {
      step: `COUNTER-FORM: the reverse image of the form, the clamping block. Its face is the form face moved out ${frac(pack + COUNTER_CLEARANCE_IN)}: the ${plies} strips glued together (${frac(pack)}) plus ${frac(COUNTER_CLEARANCE_IN)} for the tape and the glue line. Its back is straight and parallel to the form's back.`,
      sub: [
        `Every clamp then closes the two straight backs on each other, square, instead of pressing at an angle on a curve.`,
        `Screw a stop block to the base against each end of the counter-form, so it cannot creep along the slope of the S while the clamps tighten.`,
        `Dry-fit it with the strips in place before any glue: the channel should be snug and even from end to end, with no gap you can slide a feeler under and no place where the counter-form rides on the strips.`,
      ],
    },
    { step: 'TAPE: packing tape over the form face and the counter-form face, so the epoxy cannot glue the rail to either.' },
    { step: `SPRING-BACK: none is built in, and a dry strip cannot show it. Glue ${plies} spare rail strips on the form as a test rail, a full rail's worth (the rails step's method), release it after the full clamp time (${RAIL_CLAMP_H_70F} h at 70 °F, ${h60} h at 60 °F) and measure the bow end against the form: up to ${frac(turn * sb1, 8)} is pulled home by the crossmembers at the dry fit; more than that, re-cut both patterns with the turn-in increased by the measured spring-back (the same S length); the channel must keep its width.${plies <= 2 ? ` With only ${plies} plies, expect to re-cut once.` : ''} A test rail that comes within ${frac(turn * sb1, 8)} of the form is a good rail: keep it as one of the two, and the strips for that rail become spares.` },
    {
      step: `CLAMP: ${clamps + 2} or ${clamps + 3} bar or pipe clamps of ${clampCap}" capacity or more: one at each of the ${clamps} scored ticks on both patterns, about ${frac((xEnd - L.taper.x0) / Math.max(1, clamps - 1))} apart from the S start to the bow end, plus 2 or 3 on the straight lead-in (the straight part of the form face, behind the S). Each closes square across, from the form back to the counter-form back (${frac(vTop)} apart).`,
      sub: [`Roll epoxy on ${plies > 2 ? 'every mating face' : 'both mating faces'} of the ${plies} strips (${frac(strip)} × ${frac(stripW)}${plies > 2 ? ', both faces of the middle one' : ''}), butter one face ${plies > 2 ? 'of each glue line ' : ''}with thickened epoxy, and stand them on edge on the base against the form face, the bow ends ${frac(RAIL_BOW_EXTRA_IN)} past the form's bow end, the counter-form outside.`, ...(plies > 2 ? [`With ${plies} strips there are ${plies - 1} glue lines to spread inside the epoxy's pot life: rehearse the clamping dry first, have a helper, and mix a fresh small batch for each glue line.`] : []), 'Bend the glued strips onto the form face with the counter-form set on and every clamp snug but loose.', `On the overhang, set a straight ${frac(FORM_LAYER_IN)} × ${frac(stripW)} caul on the outer strip and hold caul, strips and fence with ${Math.ceil(hang / OVERHANG_CLAMP_IN)} to ${Math.ceil(hang / OVERHANG_CLAMP_IN) + 2} large spring clamps over the top, about every ${frac(OVERHANG_CLAMP_IN)}.`, 'Then tighten the clamps together, the straight lead-in first and the bow end last. The counter-form only seats once the strips are fully bent.', `Leave it clamped for the full cure, ${RAIL_CLAMP_H_70F} h at 70 °F or ${h60} h at 60 °F, before unclamping: a bent strip springs back if it comes off early. Bend the second rail on the same form the same way: the two come off identical, and one becomes the left rail by turning it over.`],
    },
  ];
  // ── Shopping list (the same numbers as the steps above) ──
  const counterH = vTop - Math.min(...inner.map((q) => q[1]));
  const mdfSheets = (nLayers * lengthIn * (deepest + counterH)) / (48 * 96);
  const stackScrews = up5(Math.ceil((2 * (lengthIn + deepest)) / STACK_SCREW_IN));
  const materials: string[] = [
    `${TEMPLATE_PLY}: 2 laser patterns, the form pattern ${roughFrac(lengthIn)} × ${roughFrac(deepest)} and the counter-form pattern ${roughFrac(lengthIn)} × ${roughFrac(counterH)}`,
    `3/4" MDF: ${2 * nLayers} layers: ${nLayers} for the form, each ${roughFrac(lengthIn)} × ${roughFrac(deepest)}, and ${nLayers} for the counter-form, each ${roughFrac(lengthIn)} × ${roughFrac(counterH)} (about ${fractionText(Math.ceil(mdfSheets * 4 - 1e-9) / 4, 4)} of a 4 × 8 sheet)`,
    `3/4" plywood: 1 base, ${roughFrac(baseL)} × ${roughFrac(baseW)}, and 1 strip about ${roughFrac(Math.ceil(hang))} × ${roughFrac(baseW)} to carry the strips' overhang level with the base`,
    `1 straight board, 3/4" × ${roughFrac(stackH)} × ${roughFrac(Math.ceil(hang) + BASE_END_IN)}, for the fence, and 1 straight caul, 3/4" × ${roughFrac(stripW)}, for the overhang`,
    '2 stop blocks, offcuts, to keep the counter-form from creeping',
    `${plies} spare rail strips, ${roughFrac(strip)} × ${roughFrac(stripW)} × ${roughFrac(stripL)}, for the test rail, and a little epoxy to glue them`,
    `#8 × 1-5/8" screws to fix the form stack to the base, about ${stackScrews} (one every ${frac(STACK_SCREW_IN)}); more screws and wood glue to hold each stack together`,
    'packing tape (the form face and the counter-form face), and double-sided tape (to stick the patterns on the layers)',
  ];
  const sketch: Sketch = {
    w: (baseW + 4.5) * 0.5, h: (FORM_BASE_IN + stackH + 1.6) * 0.5, title: 'Section across the form at the bow end (not to scale)',
    draw: (at, sheet) => {
      const k = 0.5, paths: string[] = [], labels: string[] = [];
      const yb = FORM_BASE_IN, top = yb + stackH;
      paths.push(skRect(at, k, sheet, 0, 0, baseW, FORM_BASE_IN));
      for (let i = 0; i < nLayers; i++) paths.push(skRect(at, k, sheet, 0, yb + i * FORM_LAYER_IN, deepest, FORM_LAYER_IN));
      const y0 = yb + (stackH - railW) / 2;
      for (let i = 0; i < plies; i++) paths.push(skRect(at, k, sheet, deepest + i * strip, y0, strip, railW));
      for (let i = 0; i < nLayers; i++) paths.push(skRect(at, k, sheet, deepest + pack, yb + i * FORM_LAYER_IN, COUNTER_WALL_IN, FORM_LAYER_IN));
      const cx1 = deepest + pack + COUNTER_WALL_IN;
      paths.push(skRect(at, k, sheet, -0.6, top + 0.3, cx1 + 1.4, 0.3), skRect(at, k, sheet, -0.6, yb + stackH / 2, 0.35, top + 0.3 - (yb + stackH / 2)), skRect(at, k, sheet, cx1, yb + stackH / 2, 0.35, top + 0.3 - (yb + stackH / 2)));
      const lx = baseW + 0.3;
      for (const [pt, tx, t] of [[[deepest / 2, yb + FORM_LAYER_IN * 1.5], [lx, yb + stackH - 0.6], `${nLayers} layers of ${frac(FORM_LAYER_IN)} MDF, glued + screwed`], [[baseW - 0.5, FORM_BASE_IN / 2], [lx, -0.2], `base, 3/4" ply, ${frac(baseL)} × ${frac(baseW)}`], [[deepest + strip / 2, y0 + railW * 0.3], [lx, yb + 0.7], `${plies} oak strips ${frac(strip)} × ${frac(railW)}`], [[cx1 - COUNTER_WALL_IN / 2, yb + FORM_LAYER_IN * 1.5], [lx, yb + stackH - 0.05], `counter-form, ${nLayers} layers, face = form face + ${frac(pack)}`], [[cx1 + 0.6, top + 0.45], [lx, top + 0.6], `bar clamp every ${frac(CLEAT_SPACING_IN)}`]] as Array<[Vec2, Vec2, string]>) {
        const l = skLabel(at, k, sheet, pt, tx, t); paths.push(l.path); labels.push(l.label);
      }
      return { paths: paths.join(''), labels: labels.join('') };
    },
  };
  return {
    id: 'rail-form', title: 'Rail bending form (plan, left rail)', w, h, dims, notes, build, materials, sketch,
    subtitle: [`Form ${inch(lengthIn)} long; face offset ${inch(turn)} at the bow; ${plies} strips of ${inch(strip)} per rail.`],
    laser: [{
      id: 'rail-form', title: 'Rail bending form: form pattern and counter-form pattern', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [
        { shape: withScore(emptyShape('form-pattern', 'Form pattern', body), stationXs.map((x): Vec2[] => { const v = yOut(x) - yMin + FORM_DEPTH_IN; return [[x - xStart, v], [x - xStart, v - 1]]; })), qty: 1 },
        { shape: withScore(emptyShape('counter-form-pattern', 'Counter-form pattern', counter), stationXs.map((x): Vec2[] => [[x - xStart, vTop], [x - xStart, vTop - 1]])), qty: 1 },
      ].flatMap((it) => fitToBed(it.shape).map((shape): LaserItem => ({ shape, qty: it.qty }))),
      notes: [
        `Form pattern: the form outline, ${inch(lengthIn)} long, straight back at the bottom edge and the face curve on top; scored ticks mark the S start, the S end and the clamp stations just under the face.`,
        `Counter-form pattern: the face is the form face moved out ${inch(pack + COUNTER_CLEARANCE_IN)} (the strips' thickness plus tape and glue line); the back is straight. Its ticks sit just under the straight back.`,
        'Use each pattern as the flush-trim guide for every layer of its stack; either face up.',
      ],
    }],
    draw: (place) => {
      const F: Xf = ([u, v]) => place([u, v + vTop + counterGap]);
      const out: string[] = [`<g id="form">${outsideCut(body, F, RIB_STOCK_IN, 'rail form body')}</g>`];
      out.push(`<g id="counterform">${outsideCut(counter, place, RIB_STOCK_IN, 'counter-form body (reverse image of the form)')}</g>`);
      const g: string[] = [];
      g.push(guideEl(polyD(face, F, false), { label: 'form face' }));
      g.push(guideEl(polyD(inner, place, false), { label: 'counter-form face (form face moved out by the strips)' }));
      const sx = (x: number) => x - xStart;
      for (const [x, tt] of [[L.taper.x0, 'S starts'], [L.taper.x1, 'S ends']] as const) g.push(guideEl(polyD([[sx(x), 0], [sx(x), formH]], F, false), { dashed: true }), label(F, [sx(x) + 0.1, formH - 0.2], `${tt} (station ${inch(sx(x))})`, 0.16));
      for (let i = 0; i < clamps; i++) {
        const x = Math.min(xEnd, L.taper.x0 + i * ((xEnd - L.taper.x0) / (clamps - 1)));
        const q: Vec2 = [sx(x), yOut(x) - yMin + FORM_DEPTH_IN];
        g.push(guideEl(polyD([q, [q[0], q[1] + 0.5]], F, false)), guideEl(circleD([q[0], q[1] + 0.7], 0.19, F)));
        g.push(guideEl(polyD([[q[0], vTop], [q[0], vTop - 1]], place, false)));
      }
      g.push(dimTo(F, [0, 0], [lengthIn, 0], `form length ${inch(lengthIn)}`, -0.6));
      g.push(dimTo(F, [lengthIn, face[face.length - 1][1]], [lengthIn, FORM_DEPTH_IN], `turn-in ${inch(turn)}`, 0.7));
      g.push(dimTo(F, [lengthIn, 0], [lengthIn, FORM_DEPTH_IN], `${inch(FORM_DEPTH_IN)}`, -1.4));
      g.push(label(F, [0, formH - 0.3], 'FORM FACE (bend the strips against this curve; face = rail outer face)', 0.2));
      g.push(dimTo(place, [0, inner[0][1]], [0, vTop], `wall ${inch(vTop - inner[0][1])}`, -0.7), dimTo(place, [lengthIn, inner[inner.length - 1][1]], [lengthIn, vTop], `thickness at the bow end ${inch(vTop - inner[inner.length - 1][1])}`, 0.7));
      g.push(label(place, [0, vTop + 0.35], `COUNTER-FORM (reverse image): face = form face + ${inch(pack)}; back straight. With the strips between, its back stands ${inch(vTop)} from the form back; the clamps close the two backs on each other.`, 0.2));
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`);
      return out.join('');
    },
  };
}

// ── (c) Crown templates: the handlebow and the bow bulkhead ──
function crownPlan(parts: Part[], p: Params, L: Layout): Plan | null {
  const bar = parts.find((x) => x.id === 'handle-bar');
  const barFlat = bar && flatPattern(bar);
  const bw = bowGeometry(p, L);
  const b = L.bulkhead;
  if (!barFlat) return null;
  const crown = Math.max(0, b.zCenter - b.zCorner);
  const rc = Math.min(bulkheadCornerRadius(p), (b.zCorner - b.bot) / 2);
  // Bulkhead top: right corner foot, over the crown, to the left corner foot (y, z). Template = the top chain with a band under it.
  const chain = transomTopOutline(b.halfW, b.zCorner, crown, rc);
  const zLow = Math.min(...chain.map((q) => q[1])) - CROWN_BAND_IN;
  const bulk: Vec2[] = [...chain.map(([y, z]) => [b.halfW - y, z - zLow] as Vec2)].sort((a, c) => a[0] - c[0]);
  const bulkPoly: Vec2[] = [[0, 0], [2 * b.halfW, 0], ...[...bulk].reverse()];
  const bulkH = Math.max(...bulk.map((q) => q[1]));
  // Handlebow: the bow's own outline (the bandsawn board, both arcs), already in `flatPattern` coordinates.
  const barW = barFlat.widthIn, barH = barFlat.heightIn;
  const postU = bw.yEnd - bw.yPost, postU2 = bw.yEnd + bw.yPost;
  const GAP = 2.2;
  const w = Math.max(barW, 2 * b.halfW), h = barH + GAP + bulkH + 1.2;
  const sec = p.handleBarDiameterIn;
  const dims: FormDim[] = [
    lenDim('bow-length', 'Handlebow overall length', barW),
    lenDim('bow-height', 'Handlebow template height (its lowest end to its crown)', barH),
    lenDim('bow-chord', 'Handlebow chord between the posts', 2 * bw.yPost),
    lenDim('bow-crown', 'Handlebow crown above the post tops', bw.crownIn),
    lenDim('bow-radius', 'Handlebow arc radius', bw.radiusIn),
    angleDim('bow-slope', 'Handlebow slope over the posts', bw.postSlopeDeg),
    lenDim('bulk-span', 'Bulkhead width at the top', 2 * b.halfW),
    lenDim('bulk-crown', 'Bulkhead crown (center above the corners)', crown),
    lenDim('bulk-corner-radius', 'Bulkhead corner radius', rc),
  ];
  const notes = [
    `Both crowns are the same height, ${inch(p.handleBowCrownIn)}. The handlebow is a circular arc (radius ${inch(bw.radiusIn)}) through the two post tops that rises ${inch(bw.crownIn)} at the middle and runs on to the sled edge. The bulkhead top is a shallow parabolic crown ${inch(crown)} above its corners (${inch(rc)} corner radius), the same curve as the transom top.`,
    `Handlebow template: the whole bow outline, ${inch(barW)} long, ${inch(sec)} section (the underside is the parallel arc). Lay the arc on the 5/4 board with the grain following it, bandsaw outside the line, then flush-trim with a pattern bit. The post stations are marked ${inch(bw.yPost)} either side of the center line (the post tops are sawn to the ${fmt(Math.round(bw.postSlopeDeg))} degree slope).`,
    `Bulkhead crown template: the top edge of the bow bulkhead, ${inch(2 * b.halfW)} wide, with ${inch(CROWN_BAND_IN)} of template band under the curve. Set it on the oak blank flush to the corner-height line, trace, and bandsaw. The Shaper cuts the bulkhead itself; this is the check and the fallback.`,
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATES (laser): cut TWO templates in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing, one piece each: the handlebow (upper outline, ${frac(barW)} × ${frac(barH)}) and the bow bulkhead crown (lower outline, ${frac(2 * b.halfW)} wide).` },
    { step: 'The laser scores the post stations and the post-top height line on the handlebow template, and the corner-height line on the bulkhead template.' },
    {
      step: `HANDLEBOW: a tracing and routing pattern for the ${frac(sec)} board.`,
      sub: ['Stick the template to the board with double-sided tape, the arc laid along the grain; trace both arcs and the post stations.', 'Bandsaw 1/16" outside the lines.', `Flush-trim to the template with a top-bearing pattern bit; the bow is ${frac(sec)} thick, so finish from the other face with a bottom-bearing flush-trim bit riding the trimmed edge.`],
    },
    { step: 'BULKHEAD: set the template on the oak blank, flush with the corner-height line, and trace. The Shaper cuts the bulkhead itself: use the template to check its crown, or as the pattern if cutting it by hand.' },
    { step: 'No base, braces, clamps or spring-back: these are tracing and routing templates, nothing is bent.' },
  ];
  const materials: string[] = [
    `${TEMPLATE_PLY}: 2 laser templates, the handlebow ${roughFrac(barW)} × ${roughFrac(barH)} and the bow bulkhead crown ${roughFrac(2 * b.halfW)} × ${roughFrac(bulkH)}`,
    'double-sided tape, to stick a template on the board',
  ];
  return {
    id: 'crown-templates', title: 'Crown templates: handlebow and bow bulkhead', w, h, dims, notes, build, materials,
    laser: [{
      id: 'crown-templates', title: 'Crown templates: handlebow and bow bulkhead', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [
        { shape: withScore(emptyShape('handlebow-template', 'Handlebow template', barFlat.outer), [[[postU, 0], [postU, barH]], [[postU2, 0], [postU2, barH]], [[0, barH - bw.crownIn], [barW, barH - bw.crownIn]]]), qty: 1 },
        { shape: withScore(emptyShape('bulkhead-crown-template', 'Bow bulkhead crown template', bulkPoly), [[[0, bulkH - crown], [2 * b.halfW, bulkH - crown]]]), qty: 1 },
      ],
      notes: ['Handlebow: scored post stations either side of the center line and the post-top height line.', 'Bulkhead crown: scored corner-height line; set it flush to that line on the oak blank.'],
    }],
    subtitle: [`Handlebow crown ${inch(bw.crownIn)}, radius ${inch(bw.radiusIn)}; bulkhead crown ${inch(crown)}, ${inch(2 * b.halfW)} wide.`],
    draw: (place) => {
      const B: Xf = ([u, v]) => place([u, v]);
      const H: Xf = ([u, v]) => place([u, v + bulkH + GAP]);
      const out: string[] = [];
      out.push(`<g id="bulkhead">${outsideCut(bulkPoly, B, TEMPLATE_STOCK_IN, 'bulkhead crown template')}</g>`);
      out.push(`<g id="handlebow">${outsideCut(barFlat.outer, H, TEMPLATE_STOCK_IN, 'handlebow template')}</g>`);
      const g: string[] = [];
      // Bow: post stations and the post-top height line.
      for (const u of [postU, postU2]) g.push(guideEl(polyD([[u, 0], [u, barH]], H, false), { dashed: true }), label(H, [u + 0.1, barH + 0.25], `post station ${inch(bw.yPost)} ${u < barW / 2 ? 'left' : 'right'} of the center line`, 0.15));
      g.push(guideEl(polyD([[0, barH], [barW, barH]], H, false), { dashed: true, label: 'crown height' }), guideEl(polyD([[0, barH - bw.crownIn], [barW, barH - bw.crownIn]], H, false), { dashed: true, label: 'post-top height (centerline)' }));
      g.push(dimTo(H, [0, 0], [barW, 0], `overall ${inch(barW)}`, -0.6), dimTo(H, [postU, barH + 0.0], [postU2, barH + 0.0], `post chord ${inch(2 * bw.yPost)}`, 0.5));
      g.push(dimTo(H, [barW + 0.2, barH - bw.crownIn], [barW + 0.2, barH], `crown ${inch(bw.crownIn)}`, -0.6));
      g.push(label(H, [0, barH + 1.05], `HANDLEBOW template: radius ${inch(bw.radiusIn)}, ${inch(sec)} section`, 0.2));
      // Bulkhead.
      g.push(guideEl(polyD([[0, bulkH - crown], [2 * b.halfW, bulkH - crown]], B, false), { dashed: true, label: 'corner height' }));
      g.push(dimTo(B, [0, 0], [2 * b.halfW, 0], `width ${inch(2 * b.halfW)}`, -0.6), dimTo(B, [2 * b.halfW + 0.2, bulkH - crown], [2 * b.halfW + 0.2, bulkH], `crown ${inch(crown)}`, -0.6));
      g.push(label(B, [0, bulkH + 0.35], 'BOW BULKHEAD crown template (top edge)', 0.2));
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`);
      return out.join('');
    },
  };
}

// ── (d) The brake-flap router template ──
function flapPlan(parts: Part[], p: Params): Plan | null {
  const flap = parts.find((x) => x.id === 'brake-flap-L') ?? parts.find((x) => x.partNo === 'brake-flap');
  const d = flap && analyzeShaperPart(flap, parts, p);
  if (!flap || !d) return null;
  const f = d.f;
  const marks = d.items.filter((i) => i.k === 'drill');
  const cuts = d.items.filter((i) => i.k === 'cutHole' || i.k === 'cutLoop');
  const crossLines = d.items.filter((i): i is Extract<typeof i, { k: 'line' }> => i.k === 'line' && i.label === 'cross hole');
  const w = f.widthIn, h = f.heightIn + 0.6;
  const dims: FormDim[] = [
    lenDim('flap-length', 'Flap length', f.widthIn),
    lenDim('flap-width', 'Flap full width', f.heightIn),
    lenDim('flap-thickness', 'Flap thickness (stock)', f.thicknessIn),
    countDim('pilot-marks', 'Drill guide holes', marks.length, 'hole'),
  ];
  const notes = [
    `Router template for a pattern bit: the outline is the finished flap, and the bit's bearing rides its edge (${inch(TEMPLATE_STOCK_IN)} hardboard or MDF, flat on top of the ${inch(f.thicknessIn)} oak blank). Rough the blank out on the bandsaw about 1/16" proud, then flush-trim.`,
    `Drill guide: the ${marks.length} marks are pilot holes (pivot-block and shoe-block screws), drilled through the template with the oak blank under it. The dashed line marks the pivot pin cross hole; drill it in place with the knee clamped on. The shoe screws come in from the underside.`,
    `Left flap shown; the right flap is the mirror image (the screw eye on the end face is inboard). Round over all edges after trimming.`,
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATE (laser): cut ONE template in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing, to the outline at offset 0 (${frac(f.widthIn)} × ${frac(f.heightIn)}): the bit's bearing rides its edge.` },
    { step: `The laser cuts the ${marks.length} guide holes (${frac(GUIDE_HOLE_IN)}, for a 1/8" bit) at the marks and scores the pivot cross-hole line.` },
    { step: `Optional: glue a second layer of ${frac(TEMPLATE_STOCK_IN)} plywood under it and flush-trim it to the first, so a bearing up to 1/2" long has a full edge to ride.` },
    {
      step: `USE: rough the ${frac(f.thicknessIn)} oak blank 1/16" proud on the bandsaw, stick the template on with double-sided tape, drill the pilots through the guide holes, then flush-trim with a pattern bit.`,
      sub: ['For the right flap flip the template over (mirror image): the screw eye goes inboard on both.', 'Round over all edges after trimming. No base, braces or clamps: this is a routing template.'],
    },
  ];
  const materials: string[] = [
    `${TEMPLATE_PLY}: 1 laser template, ${roughFrac(f.widthIn)} × ${roughFrac(f.heightIn)}, and a second layer the same size if you want a longer edge for the bearing`,
    'double-sided tape, to stick the template on the oak blank',
  ];
  return {
    id: 'brake-flap-template', title: 'Brake flap router template (left flap)', w, h, dims, notes, build, materials,
    laser: [{
      id: 'brake-flap-template', title: 'Brake flap router template (left flap)', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [{
        shape: {
          ...emptyShape('brake-flap-template', 'Brake flap template', f.outer),
          circles: [...marks.flatMap((m) => (m.k === 'drill' ? [{ c: m.c, dia: GUIDE_HOLE_IN }] : [])), ...cuts.flatMap((i) => (i.k === 'cutHole' ? [{ c: i.c, dia: i.dia }] : []))],
          holes: cuts.flatMap((i) => (i.k === 'cutLoop' ? [i.loop] : [])),
          score: crossLines.map((l) => l.pts),
        },
        qty: 1,
      }],
      notes: [`Left flap shown; for the right flap turn the template over. ${marks.length} guide holes of ${inch(GUIDE_HOLE_IN)} are cut through; the dashed pivot cross-hole line is scored.`],
    }],
    subtitle: [`Outline offset 0; ${inch(f.widthIn)} x ${inch(f.heightIn)}; ${marks.length} drill guide holes.`],
    draw: (place) => {
      const T: Xf = ([u, v]) => place([u, v + 0.3]);
      const out: string[] = [`<g id="outline">${outsideCut(f.outer, T, TEMPLATE_STOCK_IN, 'brake flap outline (template, offset 0)')}</g>`];
      const inside = cuts.map((i) => (i.k === 'cutHole' ? pathEl({ cutType: 'inside', d: circleD(i.c, i.dia, T), depthIn: TEMPLATE_STOCK_IN + BREAKTHROUGH_IN }) : i.k === 'cutLoop' ? pathEl({ cutType: 'inside', d: polyD(i.loop, T), depthIn: TEMPLATE_STOCK_IN + BREAKTHROUGH_IN }) : '')).join('');
      out.push(`<g id="holes">${inside}</g>`);
      const g: string[] = [];
      for (const m of marks) if (m.k === 'drill') g.push(guideEl(circleD(m.c, Math.max(m.dia, 0.19), T)), guideEl(polyD([[m.c[0] - 0.2, m.c[1]], [m.c[0] + 0.2, m.c[1]]], T, false)), guideEl(polyD([[m.c[0], m.c[1] - 0.2], [m.c[0], m.c[1] + 0.2]], T, false)));
      for (const l of crossLines) g.push(guideEl(polyD(l.pts, T, false), { dashed: true }), label(T, [l.pts[0][0] - 0.1, f.heightIn + 0.15], 'pivot pin cross hole', 0.14, 'end'));
      g.push(dimTo(T, [0, 0], [f.widthIn, 0], `length ${inch(f.widthIn)}`, -0.5), dimTo(T, [f.widthIn * 0.55, 0], [f.widthIn * 0.55, f.heightIn], `width ${inch(f.heightIn)}`, 0.0 + 0.5));
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`);
      return out.join('');
    },
  };
}

// ── (i) The brake-shoe template: the side profile, with the curve the pad's face follows round the tire ──
/** The radius gauge reaches this far (in) past each end of the shoe, so it bridges the whole curved face. */
const SHOE_GAUGE_PAST_IN = 0.5;
/** The radius gauge's straight edge sits this far (in) below its arc's ends: enough to hold. */
const SHOE_GAUGE_BACK_IN = 1;
/**
 * One 1/4 in plywood template of the shoe block's side profile, drawn with its glue face (the flap underside) level on top: the concave face below is the arc at the tire radius plus the pad
 * thickness, about the axle. The two ends are plumb on the sled, so they lean the flap's slope off square to the glue face. Traced on both side faces of the blank and bandsawn: the block is
 * too small to flush-trim safely. A second piece is the convex radius gauge for that face, to check the cut and to sand it fair. Both shoes have the same profile, so the template has no hand.
 */
function shoePlan(parts: Part[], p: Params): Plan | null {
  const part = parts.find((x) => x.partNo === 'brake-shoe');
  if (!part) return null;
  const g = brakeOf(p);
  const sh = g.shoe, R = sh.R, s = g.sigma;
  // Template frame: u forward along the flap underside (toward the pivot), v up, normal to it; the glue face is the top edge.
  const fwd: Vec2 = [Math.cos(s), Math.sin(s)], up: Vec2 = [-Math.sin(s), Math.cos(s)];
  const raw = (q: readonly number[]): Vec2 => [q[0] * fwd[0] + q[1] * fwd[1], q[0] * up[0] + q[1] * up[1]];
  const rp = sh.profile.map(raw);
  const u0 = Math.min(...rp.map((q) => q[0])), v0 = Math.min(...rp.map((q) => q[1]));
  const T0 = (q: readonly number[]): Vec2 => { const r = raw(q); return [r[0] - u0, r[1] - v0]; };
  const prof = sh.profile.map(T0);
  const nArc = sh.profile.length - 2; // the arc samples, rear end first; then the front and rear top corners
  const arc = prof.slice(0, nArc);
  const [frontTop, rearTop] = [prof[nArc], prof[nArc + 1]];
  const len = Math.max(...prof.map((q) => q[0])), tall = Math.max(...prof.map((q) => q[1]));
  const vTop = frontTop[1];
  const thin = vTop - Math.max(...arc.map((q) => q[1]));
  const rearT = vTop - arc[0][1], frontT = vTop - arc[arc.length - 1][1];
  const lean = (s * 180) / Math.PI;
  const center = T0(g.O);
  // The two shoe screws, at 1/4 and 3/4 of the shoe's length on the sled (as the flap drawing places them), drilled square to the glue face.
  const xs = sh.outline.map((q) => q[0]);
  const sx0 = Math.min(...xs), sx1 = Math.max(...xs);
  const arcV = (u: number): number => { for (let i = 1; i < arc.length; i++) { const a = arc[i - 1], b = arc[i]; if ((a[0] - u) * (b[0] - u) <= 0 && Math.abs(b[0] - a[0]) > 1e-9) return a[1] + ((b[1] - a[1]) * (u - a[0])) / (b[0] - a[0]); } return arc[0][1]; };
  const screwU = [0.25, 0.75].map((f) => { const x = sx0 + f * (sx1 - sx0); const zTop = (g.c - g.v[0] * x) / g.v[1]; return T0([x, zTop])[0]; });
  const screwLines: Vec2[][] = screwU.map((u): Vec2[] => [[u, arcV(u)], [u, vTop]]);
  // The radius gauge: a circular segment of the same radius, its convex arc spanning the shoe and a little more, with a straight back. Drawn beside the template.
  const half = Math.asin(Math.min(0.99, (len / 2 + SHOE_GAUGE_PAST_IN) / R));
  // Circle centered on (sx, -base), so the straight back is v = 0 and the arc runs from the right end over the top to the left (counter-clockwise).
  const sx = R * Math.sin(half), base = R * Math.cos(half) - SHOE_GAUGE_BACK_IN;
  const gaugeOutline: Vec2[] = [[0, 0], [2 * sx, 0], ...Array.from({ length: 33 }, (_, i): Vec2 => { const a = half - (2 * half * i) / 32; return [sx + R * Math.sin(a), R * Math.cos(a) - base]; })];
  const gaugeW = 2 * sx, gaugeH = R - base;
  const gU0 = len + 2.4; // drawn beside the template, clear of its FRONT label
  const across = sh.w;
  const dims: FormDim[] = [
    lenDim('shoe-length', 'Shoe length along the glue face', len),
    lenDim('shoe-radius', 'Curved face radius (tire radius plus the pad)', R),
    lenDim('shoe-thin', 'Thickness at the thinnest point, square to the glue face', thin),
    lenDim('shoe-rear-end', 'Thickness at the rear end', rearT),
    lenDim('shoe-front-end', 'Thickness at the front end', frontT),
    angleDim('shoe-end-lean', 'Both ends lean off square to the glue face', lean),
    lenDim('shoe-across', 'Blank thickness across the wheel (the pad width)', across),
  ];
  // A small arrow scored near the front top corner, pointing forward: which way the ends lean, on the piece itself.
  const ax = (screwU[0] + screwU[1]) / 2 + 0.15, ay = vTop - 0.18;
  const arrow: Vec2[] = [[ax - 0.3, ay], [ax, ay], [ax - 0.08, ay + 0.06], [ax, ay], [ax - 0.08, ay - 0.06]];
  const GAUGE_LAYERS = 3;
  const stripT = Math.ceil((tall + 1 / 16) * 8 - 1e-9) / 8; // 1/16 over the profile, up to the next 1/8
  const notes = [
    `Side profile of the brake shoe block, full size, glue face on top. The bottom is the curve that faces the tire: an arc of ${inch(R)} radius (the ${inch(g.r)} tire radius plus the ${inch(p.brakePadThickIn)} pad), so the pad sits evenly on the tread.`,
    `The ends are plumb on the sled, so on the block each leans ${Math.round(lean)}° off square to the glue face, both the same way: the small scored arrow points to the front (pivot) end. Seen from above, the block is a plain ${inch(len)} × ${inch(across)} rectangle: only the side view has the curve.`,
    `Grain runs along the ${inch(len)} length, parallel to the glue face, never across it: the thin middle would snap.`,
    `Both shoes are the same: the template has no hand. The scored lines across it are the two screw stations; the screws go square to the glue face, on the center line across the block.`,
    `The radius gauge is ${GAUGE_LAYERS} laser pieces glued into one ${frac(GAUGE_LAYERS * TEMPLATE_STOCK_IN)} block, its round edge the same ${inch(R)} radius. It fits the cut face with no light under it when the curve is right, and with sandpaper stuck on it, it sands the face fair.`,
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATE (laser): cut the shoe template (${frac(len)} × ${frac(tall)}) and ${GAUGE_LAYERS} radius gauge pieces (${frac(gaugeW)} × ${frac(gaugeH)}) in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing. The laser scores the two screw stations and a small arrow to the front end.` },
    { step: `Glue the ${GAUGE_LAYERS} gauge pieces face to face, round edges flush, into one ${frac(GAUGE_LAYERS * TEMPLATE_STOCK_IN)} block, so it sits flat across the ${frac(across)} face. Once the glue is dry, sand the round edge flush.` },
    {
      step: `MARK: make both shoes from one oak strip ${frac(across)} wide, planed to ${frac(stripT)} thick (the profile is ${frac(tall)} tall at its ends), about 10" long, grain along its length. One ${frac(across)} face is the glue face; the profile goes on the two ${frac(stripT)} edges.`,
      sub: [
        `Lay the template on one ${frac(stripT)} edge, its straight top edge flush with the glue face, its rear end 1" in from the strip's end. Trace it, then trace it a second time with a 1" gap between the two, both arrows toward the same end of the strip. The extra ${frac(stripT - tall)} of thickness is below the curve and falls away with it.`,
        'Pencil the arrow on the back of the template. Turn it over for the other edge and square the first lines across the glue face to line it up. Check that its arrow points to the same end of the strip.',
        'Carry the screw stations across the glue face with a square.',
      ],
    },
    {
      step: 'SAW on the bandsaw: the curves first, while the strip is long enough to hold, then the ends.',
      sub: [
        `Stand the strip on either ${frac(stripT)} edge, the ${frac(across)} width upright and the glue face against the fence (never free-hand it upright), and saw each curve just outside the line with a 1/4" or 3/8" blade.`,
        `Cut the four ends on the lines the same way up, the glue face against the miter gauge, set ${Math.round(lean)}° so the blade follows the end lines (each end's glue-face corner leans toward the arrow). A push block for the last cut.`,
      ],
    },
    {
      step: 'SAND AND CHECK: bring each curve to the line and check it with the gauge.',
      sub: [
        'Sand on a spindle sander (a 2" drum fits the curve), or with sandpaper stuck on the gauge block, stroking along the curve.',
        `Check with the gauge at both edges and the middle of the ${frac(across)} width: no light you can see under it.`,
      ],
    },
  ];
  const materials: string[] = [
    `${TEMPLATE_PLY}: 1 laser template, ${roughFrac(len)} × ${roughFrac(tall)}, and ${GAUGE_LAYERS} gauge pieces, ${roughFrac(gaugeW)} × ${roughFrac(gaugeH)}`,
    `oak: one strip ${roughFrac(across)} × ${frac(stripT)} × 10" for both shoes (the cut list's two blanks, left joined)`,
    'wood glue for the gauge; adhesive-backed sandpaper, 80 grit',
  ];
  return {
    id: 'brake-shoe-template', title: 'Brake shoe template and radius gauge', w: 1.3 + gU0 + gaugeW, h: Math.max(tall, gaugeH) + 1.6, dims, notes, build, materials,
    laser: [{
      id: 'brake-shoe-template', title: 'Brake shoe template and radius gauge', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [
        { shape: withScore(emptyShape('brake-shoe-template', 'Brake shoe template (either shoe)', prof), [...screwLines, arrow]), qty: 1 },
        { shape: emptyShape('brake-shoe-gauge', `Brake shoe radius gauge (${inch(R)} radius)`, gaugeOutline), qty: GAUGE_LAYERS },
      ],
      notes: [`The shoe's side profile, glue face along the straight top edge; the two scored lines are the screw stations and the scored arrow points to the front (pivot) end. The ${GAUGE_LAYERS} gauge pieces glue into one block; their round edge is the ${inch(R)} radius of the curved face. Both shoes use the same template.`],
    }],
    subtitle: [`${inch(len)} long; curved face ${inch(R)} radius; ${inch(thin)} at the thinnest; both shoes.`],
    draw: (place) => {
      const T: Xf = ([u, v]) => place([u + 1.3, v + 1.0]);
      const out: string[] = [`<g id="outline">${outsideCut(prof, T, TEMPLATE_STOCK_IN, 'brake shoe profile (template, offset 0)')}</g>`];
      const gl: string[] = [];
      for (const l of screwLines) gl.push(guideEl(polyD(l, T, false), { dashed: true }));
      gl.push(guideEl(polyD(arrow, T, false)));
      // Radius leaders from the axle center (far below the sheet) toward the arc's ends, stopped short so the drawing stays small.
      for (const q of [arc[0], arc[arc.length - 1]]) { const d = Math.hypot(q[0] - center[0], q[1] - center[1]); const k = Math.max(0, 1 - 0.7 / d); gl.push(guideEl(polyD([[center[0] + (q[0] - center[0]) * k, center[1] + (q[1] - center[1]) * k], q], T, false), { dashed: true })); }
      gl.push(label(T, [len / 2, -0.55], `curved face: ${inch(R)} radius (to the tire)`, 0.14, 'middle'), label(T, [len / 2, -0.8], 'dashed: the two screw stations', 0.12, 'middle'));
      gl.push(label(T, [len / 2, vTop + 0.12], 'TOP: glue face (the flap underside)', 0.14, 'middle'));
      gl.push(label(T, [Math.min(0, rearTop[0]) - 0.75, vTop / 2], 'REAR', 0.13, 'end'), label(T, [Math.min(0, rearTop[0]) - 0.75, vTop / 2 - 0.2], '(foot end)', 0.11, 'end'));
      gl.push(label(T, [Math.max(len, frontTop[0]) + 0.75, vTop / 2], 'FRONT', 0.13, 'start'), label(T, [Math.max(len, frontTop[0]) + 0.75, vTop / 2 - 0.2], '(pivot end)', 0.11, 'start'));
      gl.push(dimTo(T, [0, vTop], [len, vTop], `length ${inch(len)}`, 0.75));
      gl.push(dimTo(T, [arc[0][0], arc[0][1]], [arc[0][0], vTop], `${inch(rearT)}`, 0.4), dimTo(T, [arc[arc.length - 1][0], arc[arc.length - 1][1]], [arc[arc.length - 1][0], vTop], `${inch(frontT)}`, -0.4));
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${gl.join('')}</g>`);
      // The radius gauge beside it, its straight back on the same base line.
      const G: Xf = ([u, v]) => T([gU0 + u, v]);
      out.push(`<g id="gauge">${outsideCut(gaugeOutline, G, TEMPLATE_STOCK_IN, `radius gauge, ${inch(R)} radius (offset 0)`)}</g>`);
      out.push(`<g id="gaugeguides" ${ANNOTATION_ATTRS}>${label(G, [gaugeW / 2, gaugeH + 0.15], `radius gauge: ${inch(R)} radius (cut ${GAUGE_LAYERS}, glue together)`, 0.14, 'middle')}${dimTo(G, [0, 0], [gaugeW, 0], `${inch(gaugeW)}`, -0.45)}</g>`);
      return out.join('');
    },
  };
}

// ── (e) The brake-knee router template ──
function kneePlan(parts: Part[], p: Params): Plan | null {
  const knee = parts.find((x) => x.id === 'brake-knee-L') ?? parts.find((x) => x.partNo === 'brake-knee');
  if (!knee) return null;
  const bg = brakeOf(p);
  const k = bg.knee, pv = bg.pivot, bolts = bg.bolts;
  const thick = k.x1 - k.x0;
  // Seen from the REAR face, left knee: u runs inboard from the OUTBOARD edge, v runs up from the BOTTOM end (the knee drawing's datums).
  const U = (y: number): number => k.yOut - y;
  const V = (z: number): number => z - k.zBot;
  const outline: Vec2[] = k.poly.map(([y, z]) => [U(y), V(z)]);
  const wIn = Math.max(...outline.map((q) => q[0]));
  const hIn = V(k.zTop);
  // D-77: the flap's pocket is open at the outboard edge (no ear): its rectangle in this view runs from the outboard edge to the inboard wall, between the floor and the ceiling.
  const pocketU: [number, number] = [U(Math.max(pv.ySlot[1], k.yOut)), U(pv.ySlot[0])];
  const pocketV: [number, number] = [V(pv.zPocketBot), V(pv.zPocketTop)];
  const pocketDepth = pv.slotEndX - k.x0;
  const pinV = V(k.zTop - pv.edgeEarUp);
  const rowsV = bolts.zs.map(V);
  const legU: [number, number] = [U(k.poly[1][0]), wIn];
  // The pocket template: a strip as wide as the knee and as tall as its outboard edge, with the pocket notched into BOTH long edges (mirror-symmetric), so it registers on the top and
  // both side edges of either knee's rear face without flipping. Its v runs up from the strip's bottom edge.
  const nH = k.zTop - k.zArmBot, nDeep = pocketU[1] - pocketU[0];
  const nV: [number, number] = [nH - (k.zTop - pv.zPocketBot), nH - (k.zTop - pv.zPocketTop)];
  const notchOutline: Vec2[] = [[0, 0], [wIn, 0], [wIn, nV[0]], [wIn - nDeep, nV[0]], [wIn - nDeep, nV[1]], [wIn, nV[1]], [wIn, nH], [0, nH], [0, nV[1]], [nDeep, nV[1]], [nDeep, nV[0]], [0, nV[0]]];
  const nU0 = wIn + 1; // drawn beside the outline template
  const dims: FormDim[] = [
    lenDim('knee-width', 'Knee width (outboard edge to inboard edge)', wIn),
    lenDim('knee-height', 'Knee height (bottom end to top end)', hIn),
    lenDim('knee-thickness', 'Knee thickness (front to back)', thick),
    countDim('bolt-rows', 'Bolt-hole rows marked', rowsV.length, 'row'),
  ];
  const notes = [
    `Router template for a pattern bit: the outline is the finished knee seen from its REAR face, and the bit's bearing rides its edge (${inch(TEMPLATE_STOCK_IN)} hardboard or MDF, flat on the ${inch(thick)} thick laminated block). Bandsaw the block about 1/16" proud first, then flush-trim.`,
    `Marks (guides, not cuts): the pocket rectangle at the top end (${inch(pocketU[1] - pocketU[0])} in from the outboard edge, ${inch(hIn - pocketV[1])} to ${inch(hIn - pocketV[0])} below the top end; it is notched in the rear and center layers before the glue-up and recessed ${inch(pocketDepth)} deep from the rear face), the pivot pin line (${inch(pv.edgeEarUp)} below the top end; the pin hole itself is drilled through the strap with the flap tongue clamped in the pocket) and the ${rowsV.length} bolt rows across the leg (the columns are measured from the rear face on the knee drawing).`,
    'Left knee shown; the right knee is the mirror image. Flip the template over for it.',
    `Pocket template: a ${inch(wIn)} × ${inch(nH)} strip with the pocket notched ${inch(nDeep)} into BOTH long edges, ${inch(k.zTop - pv.zPocketTop)} to ${inch(k.zTop - pv.zPocketBot)} below its top edge. Line its top and side edges up with the knee's top and side edges on the REAR face; the notch on the outboard side is the one you rout, and the same template does the other knee without flipping. A pattern bit leaves the pocket's two inner corners round: square them with a chisel, because the tongue is square.`,
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATE (laser): cut ONE template in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing, to the outline at offset 0 (${frac(wIn)} wide × ${frac(hIn)} tall): the bit's bearing rides its edge.` },
    { step: 'The laser scores the pocket rectangle, the pivot pin line and the bolt rows, so they can be carried onto the block.' },
    { step: `Optional: glue a second layer of ${frac(TEMPLATE_STOCK_IN)} plywood under it and flush-trim it to the first, so a bearing up to 1/2" long has a full edge to ride.` },
    {
      step: `USE: bandsaw the laminated block (${inch(thick)} thick) 1/16" proud of the line, stick the template on its REAR face with double-sided tape, and flush-trim with a pattern bit.`,
      sub: ['If your bit cuts less than the block is thick, trim half the thickness, flip the block and the template over, and trim the other half from the other face.', 'For the right knee flip the template over (mirror image). No base, braces or clamps: this is a routing template.'],
    },
    {
      step: `POCKET (laser, the same file): cut the ${frac(wIn)} × ${frac(nH)} pocket template. It has the pocket notch on both long edges, so it fits either knee.`,
      sub: [
        `Tape it on the knee's REAR face, its top edge flush with the knee top and its side edges flush with the knee's sides.`,
        `Rout the notch on the OUTBOARD side ${frac(pocketDepth)} deep with a pattern bit, in passes: once the first pass is cut, the bearing can ride the pocket's own walls.`,
        'Square the two inner corners with a chisel.',
      ],
    },
  ];
  const materials: string[] = [
    `${TEMPLATE_PLY}: 1 laser template, ${roughFrac(wIn)} × ${roughFrac(hIn)}, and a second layer the same size if you want a longer edge for the bearing`,
    `${TEMPLATE_PLY}: 1 pocket template, ${roughFrac(wIn)} × ${roughFrac(nH)}`,
    'double-sided tape, to stick the template on the block',
  ];
  return {
    id: 'brake-knee-template', title: 'Brake knee router template (left knee)', w: nU0 + wIn, h: hIn + 0.6, dims, notes, build, materials,
    laser: [{
      id: 'brake-knee-template', title: 'Brake knee router template (left knee)', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [{
        shape: withScore(emptyShape('brake-knee-template', 'Brake knee template', outline), [
          rectLoop(pocketU[0], pocketV[0], pocketU[1], pocketV[1]).concat([[pocketU[0], pocketV[0]]]),
          [[0, pinV], [legU[0], pinV]],
          ...rowsV.map((v): Vec2[] => [[legU[0], v], [legU[1], v]]),
        ]),
        qty: 1,
      }, {
        shape: emptyShape('brake-knee-pocket-template', 'Brake knee pocket template (either knee)', notchOutline),
        qty: 1,
      }],
      notes: [
        'Left knee shown, seen from the REAR face; for the right knee turn the template over. Scored: the pocket rectangle, the pivot pin hole line and the bolt rows.',
        `The pocket template has the notch on both long edges, so it fits either knee as is: top and side edges flush with the knee's, rout the outboard notch ${inch(pocketDepth)} deep.`,
      ],
    }],
    subtitle: [`Outline offset 0; ${inch(wIn)} wide × ${inch(hIn)} tall; for a ${inch(thick)} thick cross-laminated block.`],
    draw: (place) => {
      const T: Xf = ([u, v]) => place([u, v + 0.3]);
      const out: string[] = [`<g id="outline">${outsideCut(outline, T, TEMPLATE_STOCK_IN, 'brake knee outline (template, offset 0)')}</g>`];
      const g: string[] = [];
      g.push(guideEl(polyD([[pocketU[0], pocketV[0]], [pocketU[1], pocketV[0]], [pocketU[1], pocketV[1]], [pocketU[0], pocketV[1]]], T, true), { dashed: true }));
      g.push(label(T, [pocketU[0], hIn + 0.15], 'pocket (open at the outboard edge)', 0.14));
      g.push(guideEl(polyD([[0, pinV], [legU[0], pinV]], T, false), { dashed: true }), label(T, [0.1, pinV + 0.08], 'pivot pin hole line', 0.13));
      for (const v of rowsV) g.push(guideEl(polyD([[legU[0], v], [legU[1], v]], T, false), { dashed: true }));
      g.push(label(T, [legU[0] + 0.1, rowsV[rowsV.length - 1] + 0.1], 'bolt rows', 0.13));
      g.push(dimTo(T, [0, 0], [wIn, 0], `width ${inch(wIn)}`, -0.5), dimTo(T, [wIn, 0], [wIn, hIn], `height ${inch(hIn)}`, 0.5));
      // The pocket template, beside it, its top edge level with the knee top.
      const N: Xf = ([u, v]) => T([nU0 + u, hIn - nH + v]);
      out.push(`<g id="pocket-template">${outsideCut(notchOutline, N, TEMPLATE_STOCK_IN, 'knee pocket template, either knee (offset 0)')}</g>`);
      g.push(label(N, [0, nH + 0.15], 'pocket template (either knee)', 0.14));
      g.push(dimTo(N, [0, nH], [wIn, nH], `${inch(wIn)}`, 0.5), dimTo(N, [wIn, nV[0]], [wIn, nV[1]], `pocket ${inch(nV[1] - nV[0])}`, 0.5), dimTo(N, [wIn - nDeep, nV[0]], [wIn, nV[0]], `${inch(nDeep)}`, -0.4));
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`);
      return out.join('');
    },
  };
}

// ── (f) The end templates: the transom and the bow bulkhead in 1/4 in plywood, tried on the hull before the oak is cut (D-94) ──
/**
 * The end templates are cut to the end's own outline at the sides and the bottom, with a strip this tall (in) across the top. The web dados run out through the end's top edge and the deck
 * dado runs between them, so a template cut to the bare outline would fall in two; the strip closes the slots and holds it in one piece.
 */
export const END_TEMPLATE_MARGIN_IN = 0.75;
/** The least plywood (in) between a slot and the template's edge for a template cut to the end's own outline (no strip). */
export const END_TEMPLATE_MIN_BRIDGE_IN = 0.125;
/** Play of a tenon or Domino slot in the end template, a side (in): about the dados' own play, so a tenon that enters its slot enters the real mortise. */
export const END_TEMPLATE_SLOT_CLEAR_IN = 1 / 64;
/** A 6 mm Domino tenon's section (in): its 6 mm thickness across the rail, its 20 mm width up and down. The template slot adds the slot play all round. */
const DOMINO_SLOT_IN: Vec2 = [6 / 25.4, 20 / 25.4];
/** A play or clearance to the nearest 1/64 in, as the shop reads it (the template's 1/64 in play would print as 1/32 at the drawings' usual 1/32). */
const inch64 = (v: number): string => `${fractionText(Math.round(v * 64) / 64, 64)}"`;

type Box = { u0: number; v0: number; u1: number; v1: number };
const axisRect = (l: Vec2[]): boolean => l.length === 4 && l.every((q, k) => { const r = l[(k + 1) % 4]; return Math.abs(q[0] - r[0]) < 1e-9 || Math.abs(q[1] - r[1]) < 1e-9; });

/** The union of axis-aligned rectangles that touch or overlap, as outline loops (counter-clockwise), so one slot is one cut. */
export function unionRects(boxes: Box[]): Vec2[][] {
  const uniq = (xs: number[]) => xs.sort((a, b) => a - b).filter((x, k, a) => k === 0 || x - a[k - 1] > 1e-7);
  const us = uniq(boxes.flatMap((b) => [b.u0, b.u1])), vs = uniq(boxes.flatMap((b) => [b.v0, b.v1]));
  const inside = (i: number, j: number) => {
    if (i < 0 || j < 0 || i >= us.length - 1 || j >= vs.length - 1) return false;
    const cu = (us[i] + us[i + 1]) / 2, cv = (vs[j] + vs[j + 1]) / 2;
    return boxes.some((b) => cu > b.u0 && cu < b.u1 && cv > b.v0 && cv < b.v1);
  };
  const key = (i: number, j: number) => `${i},${j}`;
  const next = new Map<string, [number, number][]>();
  const edge = (a: [number, number], b: [number, number]) => { const k = key(...a); next.set(k, [...(next.get(k) ?? []), b]); };
  for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < vs.length - 1; j++) {
    if (!inside(i, j)) continue;
    if (!inside(i, j - 1)) edge([i, j], [i + 1, j]);
    if (!inside(i + 1, j)) edge([i + 1, j], [i + 1, j + 1]);
    if (!inside(i, j + 1)) edge([i + 1, j + 1], [i, j + 1]);
    if (!inside(i - 1, j)) edge([i, j + 1], [i, j]);
  }
  const loops: Vec2[][] = [];
  for (const k0 of [...next.keys()]) {
    while (next.get(k0)?.length) {
      const pts: [number, number][] = [k0.split(',').map(Number) as [number, number]];
      let k = k0;
      for (let guard = 0; guard < 10000; guard++) {
        const n = next.get(k)!.shift()!;
        k = key(...n);
        if (k === k0) break;
        pts.push(n);
      }
      // keep the corners only
      const corners = pts.filter((q, m) => { const a = pts[(m + pts.length - 1) % pts.length], b = pts[(m + 1) % pts.length]; return !((a[0] === q[0] && q[0] === b[0]) || (a[1] === q[1] && q[1] === b[1])); });
      loops.push(corners.map(([i, j]): Vec2 => [us[i], vs[j]]));
    }
  }
  return loops;
}

interface EndTemplate { id: string; label: string; partId: string; outer: Vec2[]; part: Vec2[]; slots: Vec2[][]; marks: Array<{ c: Vec2; dia: number }>; w: number; h: number; slotText: string[]; filedDominos: boolean; closed: boolean }

function endTemplate(parts: Part[], p: Params, partId: string, id: string, label: string): EndTemplate | null {
  const part = parts.find((x) => x.id === partId);
  const d = part && analyzeShaperPart(part, parts, p);
  if (!part || !d) return null;
  const f = d.f, b = bbox(f.outer), M = END_TEMPLATE_MARGIN_IN, c = END_TEMPLATE_SLOT_CLEAR_IN;
  const shift = ([u, v]: Vec2): Vec2 => [u - b.u0, v - b.v0];
  const grow = (q: Box, by: number): Box => ({ u0: q.u0 - by, v0: q.v0 - by, u1: q.u1 + by, v1: q.v1 + by });
  const pockets = d.items.filter((i): i is Extract<typeof i, { k: 'pocket' }> => i.k === 'pocket');
  const slotText: string[] = [];
  // Mortises and Dominos: round-ended slots with the play all round. Dados: their union, one slot per run of dados that meet (the web dados and the deck dado at each end).
  const slots: Vec2[][] = [];
  const dados: Box[] = [];
  for (const pk of pockets) {
    const isMortise = /^(mortise|domino)/.test(pk.label);
    if (isMortise) {
      slotText.push(pk.label.replace(/^mortise-tenon for /, 'rail mortise ').replace(/^domino for /, 'Domino mortise for '));
      slots.push(roundEndSlot(grow(bbox(pk.loop), c)).map(shift));
    } else if (axisRect(pk.loop)) dados.push(bbox(pk.loop));
    else slots.push(pk.loop.map(shift));
  }
  if (dados.length) slots.unshift(...unionRects(dados).map((l) => l.map(shift)));
  // A Domino joint is an edge joint (not in the Shaper file): its slot comes from the rail's own joint, in the same pattern coordinates as the dados (the left web's dado tells which way u runs).
  const ab = worldAABB(part);
  const W = b.u1 - b.u0;
  const webL = pockets.find((pk) => /side-L-web/.test(pk.label));
  const sgn = webL ? (bbox(webL.loop).u0 > W / 2 ? 1 : -1) : 1;
  // D-106: when the Shaper file cuts the Domino mortises, they are already among the pockets above.
  const filedDominos = pockets.some((pk) => /^domino/.test(pk.label));
  for (const r of parts.filter((x) => !filedDominos && /^rail-[LR]$/.test(x.id))) {
    for (const j of (r.joints ?? []).filter((q) => q.type === 'domino' && q.to === partId)) {
      for (const a of j.at ?? []) {
        const w = transformPoint(r.transform, a);
        const uc = W / 2 + sgn * w[1], vc = w[2] - ab.min[2];
        slots.push(roundEndSlot({ u0: uc - DOMINO_SLOT_IN[0] / 2 - c, v0: vc - DOMINO_SLOT_IN[1] / 2 - c, u1: uc + DOMINO_SLOT_IN[0] / 2 + c, v1: vc + DOMINO_SLOT_IN[1] / 2 + c }).map(shift));
        slotText.push(`Domino place for ${r.id}`);
      }
    }
  }
  // The hand hole is cut through like the real one; drilled holes are only marked.
  for (const i of d.items) if (i.k === 'cutLoop') slots.push(i.loop.map(shift));
  const marks = d.items.flatMap((i) => (i.k === 'drill' || i.k === 'cutHole' ? [{ c: shift(i.c), dia: Math.max(i.dia, 0.19) }] : []));
  const H = b.v1 - b.v0;
  // Where every slot stops inside the end's outline (the bow's stopped dados, D-107), the template is the end's own outline; where a dado runs out through the top edge, a strip across the top.
  const own = f.outer.map(shift);
  const closed = slots.every((l) => l.every((q) => pointInPoly(q, own) && distToPoly(q, own) >= END_TEMPLATE_MIN_BRIDGE_IN));
  const outer = closed ? own : rectLoop(0, 0, W, H + M);
  return { id, label, partId, outer, part: own, slots, marks, w: W, h: closed ? H : H + M, slotText, filedDominos, closed };
}

function endTemplatesPlan(parts: Part[], p: Params): Plan | null {
  const tr = endTemplate(parts, p, 'transom-rear', 'transom-template', 'Rear transom template');
  const bh = endTemplate(parts, p, 'bow-bulkhead', 'bulkhead-template', 'Bow bulkhead template');
  const ts = [tr, bh].filter((x): x is EndTemplate => x !== null);
  if (!ts.length) return null;
  const GAP = 1.2;
  const w = Math.max(...ts.map((t) => t.w)), h = ts.reduce((a, t) => a + t.h, 0) + GAP * (ts.length - 1) + 0.6;
  const M = END_TEMPLATE_MARGIN_IN;
  const dims: FormDim[] = ts.flatMap((t) => [lenDim(`${t.id}-width`, `${t.label}: width`, t.w), lenDim(`${t.id}-height`, `${t.label}: height`, t.h), countDim(`${t.id}-slots`, `${t.label}: slots cut through`, t.slots.length, 'slot')]);
  const notes = [
    `Fit-check templates, not routing templates. ${ts.map((t) => t.closed ? `The ${t.label.toLowerCase()} is cut to the end's own outline (its web dados stop inside the oak).` : `The ${t.label.toLowerCase()} is cut to the end's own sides and bottom, with a ${inch(M)} strip across the top that holds it in one piece (its web dados run out through the top edge, so without the strip the slots would cut it in two).`).join(' ')} The web dados and the deck dado are one slot; the rail mortises (and at the bow the two Domino places) are round-ended slots; the hand hole is cut through.`,
    `The tenon and Domino slots are ${inch64(END_TEMPLATE_SLOT_CLEAR_IN)} over a side, about the play of the dados (the laser's kerf adds a hair): a template that goes on by hand is the first check; the oak end's dry fit is the last.`,
    'Push each straight onto its end of the built hull, by hand, with dry tenons and Dominos in the rail ends. If a slot binds, measure how far it is off and move that dado or mortise in the file, then cut a new template: plywood is cheap, the glued oak panels are not.',
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATES (laser): cut ${ts.length === 2 ? 'TWO templates' : 'the template'} in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing, one piece each: ${ts.map((t) => `the ${t.label.toLowerCase()} (${frac(t.w)} × ${frac(t.h)})`).join(' and ')}.` },
    { step: `The laser cuts the outline, the dados, the mortises and the hand holes right through (${ts.reduce((a, t) => a + t.slots.length, 0)} openings in all)${ts.some((t) => t.marks.length) ? ', and marks the drilled holes' : ''}.` },
    {
      step: 'USE (at the ends step, after the hull is glued): push each template straight onto its end of the hull by hand.',
      sub: ['Dry loose tenons in the rail rear mortises and dry Dominos in the bow ones first, half standing out.', 'Every web end, the deck end and every tenon must come through its slot; the template must lie flat on all the band ends, its sides flush with the outer bands\' faces.', bh?.filedDominos ? 'The bulkhead\'s two Domino mortises are cut in its Shaper file, to the Dominos as cut in the rails: the Domino slots of the template show where.' : 'Then lay the bulkhead template on the cut bulkhead, its slots over the dados, and mark the two Domino mortises through it.'],
    },
    { step: 'No base, braces, clamps or spring-back: these are fit-check templates.' },
  ];
  const materials: string[] = [
    `${TEMPLATE_PLY}: ${ts.length} laser template${ts.length === 1 ? '' : 's'}, ${ts.map((t) => `the ${t.label.toLowerCase()} ${roughFrac(t.w)} × ${roughFrac(t.h)}`).join(' and ')}`,
  ];
  const yOf = (i: number): number => ts.slice(0, i).reduce((a, t) => a + t.h + GAP, 0);
  return {
    id: 'end-templates', title: 'End templates: rear transom and bow bulkhead', w, h, dims, notes, build, materials,
    laser: [{
      id: 'end-templates', title: 'End templates: rear transom and bow bulkhead', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: ts.map((t) => ({ shape: { ...emptyShape(t.id, t.label, t.outer), holes: t.slots, marks: t.marks }, qty: 1 })),
      notes: [`Everything red is cut through: the outline (${ts.map((t) => `the ${t.label.toLowerCase()}: ${t.closed ? 'the end\'s own outline' : `the end's own sides and bottom, a ${inch(M)} strip across the top`}`).join('; ')}), the dados as one slot, the round-ended mortise and Domino slots, and the hand hole.${ts.some((t) => t.marks.length) ? ' Drilled holes are marked (blue), not cut.' : ''}`],
    }],
    subtitle: [`${ts.map((t) => `${t.label}: ${t.closed ? 'the end\'s own outline' : `its sides and bottom, a ${inch(M)} strip across the top`}`).join('; ')}; dados, mortises and hand hole cut through; ${ts.map((t) => `${t.label.toLowerCase()} ${inch(t.w)} × ${inch(t.h)}`).join(', ')}.`],
    draw: (place) => {
      const out: string[] = [];
      const g: string[] = [];
      ts.forEach((t, i) => {
        const T: Xf = ([u, v]) => place([u, v + yOf(i)]);
        out.push(`<g id="${t.id}">${outsideCut(t.outer, T, TEMPLATE_STOCK_IN, `${t.label} (outline)`)}${t.slots.map((sl) => pathEl({ cutType: 'inside', d: polyD(sl, T), depthIn: TEMPLATE_STOCK_IN + BREAKTHROUGH_IN })).join('')}</g>`);
        if (!t.closed) g.push(guideEl(polyD(t.part, T), { dashed: true, label: `${t.label}: the end's own outline (the strip above its top edge holds the template together)` }));
        for (const m of t.marks) g.push(guideEl(circleD(m.c, m.dia, T)));
        g.push(label(T, [0, t.h + 0.2], `${t.label.toUpperCase()} (dashed line: the end itself)`, 0.2));
        g.push(dimTo(T, [0, 0], [t.w, 0], `width ${inch(t.w)}`, -0.5), dimTo(T, [t.w, 0], [t.w, t.h], `height ${inch(t.h)}`, 0.5));
      });
      out.push(`<g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`);
      return out.join('');
    },
  };
}

// ── (g) The sheer template: the curve the gunwale bands are sawn to (D-105) ──
/**
 * One 1/4 in plywood template, the size of the band blank, with the band's outline cut through as a window. The blank lies under it, its jointed edge and its rear end on the template's
 * straight bottom and rear edges, and the window is traced on it. The curve is the sheer in the developed plane of the web (the plan S unrolled), so the band, bent only across its
 * thickness to the S, comes out right on the side form.
 */
function sheerTemplatePlan(parts: Part[], p: Params, L: Layout): Plan | null {
  const band = parts.find((x) => x.id === 'side-L-gunwale');
  if (!band) return null;
  const sb = sheerBlank(L, p, L.sideBand);
  const W = sb.stock.l, H = sb.stock.w;
  const window: Vec2[] = [...sb.top, ...[...sb.bottom].reverse()];
  const n = sb.top.length;
  const outer = rectLoop(0, 0, W, H);
  // The band's net ends (the transom's inner face and the bulkhead's face): scored across the window, so the length that stays is visible.
  const endLines: Vec2[][] = [[sb.top[1], sb.bottom[1]], [sb.top[n - 2], sb.bottom[n - 2]]];
  const dropIn = Math.max(...sb.top.map((q) => q[1])) - Math.min(...sb.top.map((q) => q[1]));
  const netIn = Math.hypot(sb.top[n - 2][0] - sb.top[1][0], sb.top[n - 2][1] - sb.top[1][1]);
  const bandsN = parts.filter((x) => /^side-[LR]-gunwale(-in)?$/.test(x.id)).length;
  const dims: FormDim[] = [
    lenDim('sheer-template-length', 'Template and blank: length', W),
    lenDim('sheer-template-width', 'Template and blank: width', H),
    lenDim('sheer-template-band', 'Band height', L.railBand),
    lenDim('sheer-template-margin', 'Oak left outside the curve', p.sheerBlankMarginIn),
    lenDim('sheer-template-drop', 'Rise of the curve across the blank', dropIn),
    lenDim('sheer-template-net', 'Band between the transom and the bulkhead (along the top)', netIn),
    angleDim('sheer-template-tilt', 'Chord of the sheer, from level', sb.chordDeg),
    angleDim('sheer-template-runout', 'Most the grain runs out of a cut edge', sb.runOutDeg),
    countDim('sheer-template-bands', 'Bands sawn to it', bandsN, 'band'),
  ];
  const notes = [
    `The window is the gunwale band in the developed plane of the web, the plan S unrolled flat. Saw to it, and the band needs only to bend across its thickness to the S on the side form, which a ${frac(L.sideBand)} strip does easily.`,
    `The blank lies along the chord of the sheer (the line from one end of the curve to the other), which tilts ${Math.round(sb.chordDeg)}° from level, so the grain runs out of the cut edges by ${Math.round(sb.runOutDeg)}° at most, at the ends. That is as little as any layout gives.`,
    `The window runs ${frac(sb.pastRearIn)} past the rear end and ${frac(sb.pastBowIn)} past the bow end of the sides, straight on along the end tangent: the web's reach into the transom and bulkhead and ${frac(p.gunwaleEndLongIn)} more for the end stops. The scored lines across the window are the transom's inner face and the bulkhead's face.`,
    `All ${bandsN} bands are the same shape (a left band turned over is a right band), so one template saws them all.`,
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATE (laser): cut ONE template in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing, ${frac(W)} × ${frac(H)}, with the band's outline cut through as a window.` },
    {
      step: `USE (side forms step, before the bands are glued): saw each of the ${bandsN} gunwale bands to the window.`,
      sub: [
        `Plane the blank to its final thickness (${frac(L.sideBand)}) and joint one long edge straight. That jointed edge and a square-cut rear end go against the template's bottom and rear edges.`,
        "Lay the template on the blank, its bottom edge on the jointed edge and its rear end flush with the blank's. Clamp it.",
        'Trace inside the window with a pencil: the top curve, the bottom curve and the two end lines. Trace the scored end lines too, to see the net ends.',
        'Bandsaw 1/16" outside the lines, the bottom curve first and then the top, on the waste side. Keep the blank flat on the table and support its length.',
        'Sand to the lines with a sanding block or a spokeshave (the curves are gentle, a radius of about 14 ft). The first band can be the pattern for the rest.',
        `Mark REAR and BOW on each band and on the template, and set them aside flat: the ends of the grain are short, so lift a band by its middle.`,
      ],
    },
    { step: 'Keep the template: a band that cracks while it is sawn or bent is replaced with a new blank and the same window.' },
    { step: 'No base, braces, clamps or spring-back: this is a sawing template.' },
  ];
  const materials = [`${TEMPLATE_PLY}: one laser template, ${roughFrac(W)} × ${roughFrac(H)}`];
  return {
    id: 'sheer-template', title: 'Sheer template: the gunwale band', w: W, h: H + 1.2, dims, notes, build, materials,
    laser: [{
      id: 'sheer-template', title: 'Sheer template: the gunwale band', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [{ shape: { ...emptyShape('sheer-template', 'Sheer template', outer), holes: [window], score: endLines }, qty: 1 }],
      notes: ['The window (red) is cut through; the two scored lines across it (blue) are the transom face and the bulkhead face. Longer than the basic laser set (39"): it needs the extension rails.'],
    }],
    subtitle: [`${frac(W)} × ${frac(H)}; the band's outline cut through as a window, the curve ${frac(dropIn)} high across the blank, the chord ${Math.round(sb.chordDeg)}° from level.`],
    draw: (place) => {
      const T: Xf = ([u, v]) => place([u, v + 1.2]);
      const g: string[] = [];
      g.push(label(T, [0, -0.35], 'REAR (the high end)', 0.2), label(T, [W, -0.35], 'BOW', 0.2, 'end'));
      for (const e of endLines) g.push(guideEl(polyD(e, T), { dashed: true, label: 'the transom or bulkhead face' }));
      g.push(dimTo(T, [0, 0], [W, 0], `length ${inch(W)}`, -0.6), dimTo(T, [W, 0], [W, H], `width ${inch(H)}`, 0.6));
      g.push(label(T, [0, H + 0.2], 'Bottom edge of the template on the jointed edge of the blank; rear end flush', 0.18));
      return `<g id="sheer-template">${outsideCut(outer, T, TEMPLATE_STOCK_IN, 'Sheer template (outline)')}${pathEl({ cutType: 'inside', d: polyD(window, T), depthIn: TEMPLATE_STOCK_IN + BREAKTHROUGH_IN, label: 'Band window' })}</g><g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`;
    },
  };
}

// ── (h) The bridle-tongue router template ──
/**
 * One 1/4 in plywood template of the tongue's plan outline (the T head, the taper, the stem), with the layout lines scored on it: the centerline, the two carriage-bolt axes through the head and
 * the three lines of the bridle-sleeve hole across the stem. The 8/4 oak blank is bandsawn outside the line, the template is taped on its face and the edge is flush-trimmed with a pattern bit.
 * The tongue is symmetric about its centerline, so the template has no hand and needs no flipping.
 */
function tonguePlan(parts: Part[], p: Params, L: Layout): Plan | null {
  const tg = parts.find((x) => x.id === 'bridle-tongue');
  const f = tg && flatPattern(tg);
  if (!tg || !f) return null;
  const c = f.heightIn / 2; // the centerline, across the pattern
  const xb = L.king.x + L.beamF.thick / 2; // the beam's front face (the head's rear face)
  const uHole = f.toPattern([L.tongue.holeX, 0, 0])[0];
  const holeR = p.tongueHoleDiaIn / 2, bw = p.tongueWidthIn / 2;
  const boltEnd = f.toPattern([xb + p.tongueHeadLenIn, 0, 0])[0];
  const score: Vec2[][] = [
    [[0, c], [f.widthIn, c]],
    ...[1, -1].map((s): Vec2[] => [[0, c + s * p.tongueBoltOffsetIn], [boltEnd, c + s * p.tongueBoltOffsetIn]]),
    ...[-holeR, 0, holeR].map((d): Vec2[] => [[uHole + d, c - bw], [uHole + d, c + bw]]),
  ];
  const long = f.widthIn > 39;
  const dims: FormDim[] = [
    lenDim('tongue-length', 'Tongue length (rear face of the head to the tip)', f.widthIn),
    lenDim('tongue-head-width', 'Head width', f.heightIn),
    lenDim('tongue-head-length', 'Head length (square front face, then the taper)', p.tongueHeadLenIn),
    lenDim('tongue-stem-width', 'Stem width in plan', p.tongueWidthIn),
    lenDim('tongue-hole-from-tip', 'Sleeve hole center, from the tip', f.widthIn - uHole),
    lenDim('tongue-bolt-offset', 'Bolt axes, each side of the centerline', p.tongueBoltOffsetIn),
    lenDim('tongue-thickness', 'Tongue board thickness (stock)', f.thicknessIn),
  ];
  const notes = [
    `Router template for a pattern bit: the outline is the finished tongue seen from above, and the bit's bearing rides its edge (${inch(TEMPLATE_STOCK_IN)} plywood, flat on the face of the ${inch(f.thicknessIn)} oak blank). The tongue is the same both ways up, so the template has no hand.`,
    `Scored (guides, not cuts): the centerline; the two carriage-bolt axes through the head, ${inch(p.tongueBoltOffsetIn)} each side of the centerline and ${inch(p.tongueHeadLenIn)} long; and the sleeve hole across the stem, its center ${inch(f.widthIn - uHole)} from the tip, with a line each side of the center for the ${inch(p.tongueHoleDiaIn)} hole.`,
    `The holes are drilled later, from the edges, at mid thickness: carry a scored line to the edge with a square. A hole in the template would only mark the face.`,
  ];
  const build: FormBuildStep[] = [
    { step: `TEMPLATE (laser): cut ONE template in ${frac(TEMPLATE_STOCK_IN)} plywood from the laser file for this drawing, to the outline at offset 0 (${frac(f.widthIn)} long × ${frac(f.heightIn)} wide): the bit's bearing rides its edge.` },
    { step: 'The laser scores the centerline, the two bolt axes and the three sleeve-hole lines, so they can be carried onto the blank.' },
    { step: `Glue a second layer of ${frac(TEMPLATE_STOCK_IN)} plywood under it and flush-trim it to the first. The oak is ${frac(f.thicknessIn)} thick, so a longer edge helps the bearing; a bit with a ${frac(f.thicknessIn / 2)} or longer cutter takes half the thickness a pass.` },
    {
      step: `USE: bandsaw the ${frac(f.thicknessIn)} oak blank 1/16" proud of the line, tape the template on its face with double-sided tape, centered on the blank, and flush-trim with a pattern bit.`,
      sub: [
        'Take light passes at the rounds into the head, where the grain runs out of the edge and can tear.',
        `If the bit cuts less than half the thickness, trim from one face, flip the blank and the template over, and trim the rest from the other face (the tongue is the same both ways up).`,
        'Pencil the scored lines on the blank before the template comes off, then square them over to the edges.',
        'No base, braces or clamps: this is a routing template.',
      ],
    },
  ];
  const materials: string[] = [
    `${TEMPLATE_PLY}: 1 laser template, ${roughFrac(f.widthIn)} × ${roughFrac(f.heightIn)}, and a second layer the same size`,
    'double-sided tape, to stick the template on the blank',
  ];
  return {
    id: 'bridle-tongue-template', title: 'Bridle tongue router template', w: f.widthIn, h: f.heightIn + 1.2, dims, notes, build, materials,
    laser: [{
      id: 'bridle-tongue-template', title: 'Bridle tongue router template', material: '1/4" Baltic birch plywood', thicknessIn: TEMPLATE_STOCK_IN,
      items: [{ shape: withScore(emptyShape('bridle-tongue-template', 'Bridle tongue template', f.outer), score), qty: 1 }],
      notes: [`The outline (red) is cut through; the centerline, the two bolt axes and the three sleeve-hole lines (blue) are scored.${long ? ' Longer than the basic laser set (39"): it needs the extension rails.' : ''}`],
    }],
    subtitle: [`Outline offset 0; ${inch(f.widthIn)} long x ${inch(f.heightIn)} wide; the centerline, bolt axes and sleeve hole scored.`],
    draw: (place) => {
      const T: Xf = ([u, v]) => place([u, v + 0.6]);
      const g: string[] = [];
      for (const l of score) g.push(guideEl(polyD(l, T, false), { dashed: true }));
      g.push(label(T, [0, f.heightIn + 0.15], 'REAR: the head, against the beam', 0.18), label(T, [f.widthIn, f.heightIn + 0.15], 'TIP', 0.18, 'end'));
      g.push(label(T, [uHole, c + bw + 0.2], 'sleeve hole', 0.14, 'middle'), label(T, [boltEnd + 0.15, c + p.tongueBoltOffsetIn], 'bolt axis', 0.14));
      g.push(dimTo(T, [0, 0], [f.widthIn, 0], `length ${inch(f.widthIn)}`, -0.5), dimTo(T, [0, 0], [0, f.heightIn], `head ${inch(f.heightIn)}`, 0.5));
      return `<g id="outline">${outsideCut(f.outer, T, TEMPLATE_STOCK_IN, 'Bridle tongue outline (template, offset 0)')}</g><g id="guides" ${ANNOTATION_ATTRS}>${g.join('')}</g>`;
    },
  };
}

/** Every form and template drawing for the current model. `opts.date` is shown beside the design revision (the caller's choice; the wall clock is never read here). */
export function formDrawings(parts: Part[], p: Params, opts: { date?: string } = {}): FormDrawing[] {
  const L = computeLayout(p);
  const plans = [sideFormPlan(parts, p, L), railFormPlan(parts, p, L), crownPlan(parts, p, L), flapPlan(parts, p), kneePlan(parts, p), endTemplatesPlan(parts, p), sheerTemplatePlan(parts, p, L), tonguePlan(parts, p, L), shoePlan(parts, p)];
  return plans.filter((x): x is Plan => x !== null).map((x) => finishDrawing(x, p, opts.date));
}

// ── Letter tiling ──

export const LETTER_W_IN = 8.5;
export const LETTER_H_IN = 11;
export const TILE_MARGIN_IN = 0.5;
/** Overlap (in) between neighbouring pages: the strip printed on both, to line them up. */
export const TILE_OVERLAP_IN = 0.5;

export interface TileWindow { page: string; row: number; col: number; x: number; y: number; w: number; h: number }

/** The page windows (in drawing inches, from the drawing's top left) that cover a `widthIn` x `heightIn` drawing on Letter pages with `TILE_MARGIN_IN` margins and `TILE_OVERLAP_IN` overlap. Labels run A1, A2, ... along a row, then B1, ... */
export function tilePlan(widthIn: number, heightIn: number): { cols: number; rows: number; windows: TileWindow[] } {
  const pw = LETTER_W_IN - 2 * TILE_MARGIN_IN, ph = LETTER_H_IN - 2 * TILE_MARGIN_IN;
  const su = pw - TILE_OVERLAP_IN, sv = ph - TILE_OVERLAP_IN;
  const cols = Math.max(1, Math.ceil((widthIn - TILE_OVERLAP_IN) / su - 1e-9));
  const rows = Math.max(1, Math.ceil((heightIn - TILE_OVERLAP_IN) / sv - 1e-9));
  const windows: TileWindow[] = [];
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) windows.push({ page: `${String.fromCharCode(65 + (r % 26))}${c + 1}`, row: r, col: c, x: c * su, y: r * sv, w: pw, h: ph });
  return { cols, rows, windows };
}

/** Line weight (in) of a cut path in a PRINT: a cut is a black outline, never a filled shape (a filled outside cut printed solid black and hid every mark under it). */
export const PRINT_CUT_STROKE_IN = 0.02;

/**
 * Rewrite a Shaper-style drawing for a printer: every outside / inside / pocket path becomes `fill="none"` with a black stroke (pockets a thinner dashed one), so the page shows the outline and the
 * guides (still blue, #0068FF) and uses almost no ink. On-line paths and guides are left as they are.
 */
export function printStyle(inner: string): string {
  // Text: the Shaper files carry it as hairline blue strokes (a guide); on paper it is plain filled blue type.
  inner = inner.split(ANNOTATION_ATTRS).join('shaper:cutType="guide" fill="#0068FF" stroke="none"');
  return inner.replace(/<path\b[^>]*>/g, (tag) => {
    const kind = /shaper:cutType="(outside|inside|pocket)"/.exec(tag)?.[1];
    if (!kind) return tag;
    const stripped = tag.replace(/\s(?:fill|stroke|stroke-width|stroke-dasharray)="[^"]*"/g, '');
    const style = kind === 'pocket' ? ` fill="none" stroke="#000000" stroke-width="0.012" stroke-dasharray="0.06 0.04"` : ` fill="none" stroke="#000000" stroke-width="${PRINT_CUT_STROKE_IN}"`;
    return stripped.replace(/^<path\b/, `<path${style}`);
  });
}

/** The bounding box (drawing inches) of the path data our drawings use: absolute M / L / H / V / Z and the relative half-circle arcs of `circleD`. Null if it cannot tell. */
export function pathBounds(d: string): { x0: number; y0: number; x1: number; y1: number } | null {
  const tok = d.match(/[MLHVZmlhvzAa]|-?\d*\.?\d+(?:e-?\d+)?/g);
  if (!tok) return null;
  let i = 0, cx = 0, cy = 0, x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, cmd = '';
  const add = (x: number, y: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  const num = () => Number(tok[i++]);
  while (i < tok.length) {
    if (/^[A-Za-z]$/.test(tok[i])) cmd = tok[i++];
    switch (cmd) {
      case 'M': case 'L': cx = num(); cy = num(); add(cx, cy); break;
      case 'H': cx = num(); add(cx, cy); break;
      case 'V': cy = num(); add(cx, cy); break;
      case 'a': { const rx = num(), ry = num(); i += 3; const dx = num(), dy = num(); const mx = cx + dx / 2, my = cy + dy / 2; add(mx - rx, my - ry); add(mx + rx, my + ry); cx += dx; cy += dy; break; }
      case 'Z': case 'z': break;
      default: return null;
    }
    if (cmd === 'Z' || cmd === 'z') cmd = '';
  }
  return Number.isFinite(x0) ? { x0, y0, x1, y1 } : null;
}

/** The polylines and circles of the path data our drawings use (absolute M / L / H / V / Z and the half-circle arcs of `circleD`); null when it cannot tell. */
function pathShapes(d: string): { lines: Array<[Vec2, Vec2]>; circles: Array<{ c: Vec2; r: number }> } | null {
  const tok = d.match(/[MLHVZmlhvzAa]|-?\d*\.?\d+(?:e-?\d+)?/g);
  if (!tok) return null;
  const lines: Array<[Vec2, Vec2]> = [], circles: Array<{ c: Vec2; r: number }> = [];
  let i = 0, cx = 0, cy = 0, sx = 0, sy = 0, cmd = '';
  const num = () => Number(tok[i++]);
  const seg = (x: number, y: number) => { lines.push([[cx, cy], [x, y]]); cx = x; cy = y; };
  while (i < tok.length) {
    if (/^[A-Za-z]$/.test(tok[i])) cmd = tok[i++];
    switch (cmd) {
      case 'M': cx = num(); cy = num(); sx = cx; sy = cy; cmd = 'L'; break;
      case 'L': seg(num(), num()); break;
      case 'H': seg(num(), cy); break;
      case 'V': seg(cx, num()); break;
      case 'a': { const rx = num(); num(); i += 3; const dx = num(), dy = num(); circles.push({ c: [cx + dx / 2, cy + dy / 2], r: rx }); cx += dx; cy += dy; break; }
      case 'Z': case 'z': if (cx !== sx || cy !== sy) seg(sx, sy); cmd = ''; break;
      default: return null;
    }
  }
  return { lines, circles };
}

/** Does the segment a-b touch the rectangle (Liang-Barsky)? */
function segmentHitsRect(a: Vec2, b: Vec2, x0: number, y0: number, x1: number, y1: number): boolean {
  let t0 = 0, t1 = 1;
  const dx = b[0] - a[0], dy = b[1] - a[1];
  for (const [p, q] of [[-dx, a[0] - x0], [dx, x1 - a[0]], [-dy, a[1] - y0], [dy, y1 - a[1]]] as const) {
    if (Math.abs(p) < 1e-12) { if (q < 0) return false; continue; }
    const t = q / p;
    if (p < 0) { if (t > t1) return false; t0 = Math.max(t0, t); } else { if (t < t0) return false; t1 = Math.min(t1, t); }
  }
  return t0 <= t1;
}

interface InkShape { lines: Array<[Vec2, Vec2]>; circles: Array<{ c: Vec2; r: number }> }

/**
 * The shapes that make a page worth printing: CUT paths (outside / inside / pocket / on-line) and DRILL MARKS (closed circles). Straight guide lines, dimension lines and labels do not: a page with only those is
 * empty paper with a ruler on it. Null when nothing could be parsed.
 */
function inkShapes(inner: string): InkShape[] | null {
  const out: InkShape[] = [];
  for (const m of inner.matchAll(/<path\b[^>]*>/g)) {
    const tag = m[0];
    const d = /\sd="([^"]*)"/.exec(tag)?.[1];
    if (!d) continue;
    const sh = pathShapes(d);
    if (!sh) return null;
    const kind = /shaper:cutType="([a-z]+)"/.exec(tag)?.[1];
    if (kind === 'outside' || kind === 'inside' || kind === 'pocket' || kind === 'online') out.push(sh);
    else if (sh.circles.length) out.push({ lines: [], circles: sh.circles }); // a guide circle is a drill mark
  }
  return out;
}

/** True if a cut path or a drill mark comes within the window (drawing inches, from the viewBox origin). */
function windowHasInk(shapes: InkShape[], win: TileWindow, minX: number, minY: number): boolean {
  const wx0 = minX + win.x, wy0 = minY + win.y, wx1 = wx0 + win.w, wy1 = wy0 + win.h;
  return shapes.some((sh) =>
    sh.lines.some(([a, b]) => segmentHitsRect(a, b, wx0, wy0, wx1, wy1)) ||
    sh.circles.some((c) => c.c[0] + c.r >= wx0 && c.c[0] - c.r <= wx1 && c.c[1] + c.r >= wy0 && c.c[1] - c.r <= wy1));
}

/** Font size (in) of the tile footer lines; a line is at most `LETTER_W_IN - 2 * TILE_MARGIN_IN` wide at about 0.55 em per character. */
const FOOT_SIZE_IN = 0.13;
const fitText = (t: string, max: number): string => (t.length > max ? `${t.slice(0, max - 1)}…` : t);

/** Split a full-scale drawing onto US Letter pages (8.5 x 11, 0.5 in margins): one SVG per page with its label, overlap alignment marks and a 1 in check square. */
export function tileForLetter(svg: string, widthIn: number, heightIn: number): string[] {
  const root = /<svg\b[^>]*>/.exec(svg);
  const vb = root && /viewBox="([-\d.]+) ([-\d.]+) ([\d.]+) ([\d.]+)"/.exec(root[0]);
  const minX = vb ? Number(vb[1]) : 0, minY = vb ? Number(vb[2]) : 0;
  const inner = printStyle(root ? svg.slice(root.index + root[0].length, svg.lastIndexOf('</svg>')) : svg);
  const titleM = /<title>([^<]*)<\/title>/.exec(svg);
  const name = titleM ? titleM[1] : 'drawing';
  const { cols, rows, windows } = tilePlan(widthIn, heightIn);
  // A page is printed only if a CUT path or a drill mark crosses its window: a page of empty paper, or of guide lines and labels alone, is skipped (the cut outline and the marks are what you trace).
  const shapes = inkShapes(inner);
  const printed = new Set(shapes && shapes.length ? windows.filter((w) => windowHasInk(shapes, w, minX, minY)).map((w) => w.page) : []);
  if (!printed.size) windows.forEach((w) => printed.add(w.page)); // nothing parsed or nothing cut: keep every page rather than none
  const at = (r: number, c: number): TileWindow | undefined => (r >= 0 && r < rows && c >= 0 && c < cols && printed.has(windows[r * cols + c].page) ? windows[r * cols + c] : undefined);
  const total = printed.size;
  const pages: string[] = [];
  let idx = 0;
  const cross = (x: number, y: number): string => `<path d="M${fmt(x - 0.15)},${fmt(y)}h0.3M${fmt(x)},${fmt(y - 0.15)}v0.3" stroke="#000" stroke-width="0.01" fill="none"/><circle cx="${fmt(x)}" cy="${fmt(y)}" r="0.06" fill="none" stroke="#000" stroke-width="0.01"/>`;
  for (const win of windows) {
    if (!printed.has(win.page)) continue;
    idx++;
    const x0 = TILE_MARGIN_IN, y0 = TILE_MARGIN_IN, x1 = x0 + win.w, y1 = y0 + win.h;
    const marks: string[] = [];
    const dash = 'stroke="#000" stroke-width="0.01" stroke-dasharray="0.08 0.06" fill="none"';
    const navs: string[] = [];
    // Registration crosses sit at the SAME DRAWING COORDINATES on neighboring pages, so two pages overlay when the crosses coincide: the window edges of this page, and the window edges of each
    // neighbor (the ends of the dashed overlap lines). Page coordinates = margin + (drawing coordinate - this window's origin).
    const xs = new Set<number>([x0, x1]), ys = new Set<number>([y0, y1]);
    const right = at(win.row, win.col + 1), left = at(win.row, win.col - 1), below = at(win.row + 1, win.col), above = at(win.row - 1, win.col);
    if (win.col + 1 < cols) { const nx = x1 - TILE_OVERLAP_IN; xs.add(nx); marks.push(`<path d="M${fmt(nx)},${y0}V${y1}" ${dash}/>`); if (right) navs.push(`->${right.page}`); }
    if (win.col > 0) { const nx = x0 + TILE_OVERLAP_IN; xs.add(nx); marks.push(`<path d="M${fmt(nx)},${y0}V${y1}" ${dash}/>`); if (left) navs.push(`<-${left.page}`); }
    if (win.row + 1 < rows) { const ny = y1 - TILE_OVERLAP_IN; ys.add(ny); marks.push(`<path d="M${x0},${fmt(ny)}H${x1}" ${dash}/>`); if (below) navs.push(`v${below.page}`); }
    if (win.row > 0) { const ny = y0 + TILE_OVERLAP_IN; ys.add(ny); marks.push(`<path d="M${x0},${fmt(ny)}H${x1}" ${dash}/>`); if (above) navs.push(`^${above.page}`); }
    for (const x of xs) for (const y of [y0, y1]) marks.push(cross(x, y));
    for (const y of ys) if (y !== y0 && y !== y1) for (const x of [x0, x1]) marks.push(cross(x, y));
    // 1 in check square at the lower left of the printable area, on top of the drawing.
    const sq = `<rect x="${fmt(x0 + 0.1)}" y="${fmt(y1 - 1.1)}" width="1" height="1" fill="#fff" fill-opacity="0.85" stroke="#000" stroke-width="0.015"/><text x="${fmt(x0 + 0.6)}" y="${fmt(y1 - 0.55)}" font-family="Helvetica, Arial, sans-serif" font-size="0.16" text-anchor="middle">1 in</text>`;
    // Two short lines, each inside the printable width: the page label and its neighbors under the printable area (0.34 in from the page bottom: some printers clip the last 0.25 in), the print instructions in the top margin.
    const label = `<text x="${fmt(x0)}" y="${fmt(y1 + 0.16)}" font-family="Helvetica, Arial, sans-serif" font-size="0.18" font-weight="bold">${win.page}</text><text x="${fmt(x0 + 0.5)}" y="${fmt(y1 + 0.16)}" font-family="Helvetica, Arial, sans-serif" font-size="${FOOT_SIZE_IN}">page ${idx} of ${total}   ${esc(fitText(name, 40))}   neighbors: ${esc(navs.join(' ') || 'none')}</text>`
      + `<text x="${fmt(x0)}" y="0.3" font-family="Helvetica, Arial, sans-serif" font-size="${FOOT_SIZE_IN}">${esc(`print at 100%; overlay neighbors so the crosses coincide, then trim (${frac(win.x)}, ${frac(win.y)})`)}</text>`;
    const big = `<text x="${fmt(x1 - 0.1)}" y="${fmt(y0 + 0.5)}" font-family="Helvetica, Arial, sans-serif" font-size="0.5" text-anchor="end" fill="#999" fill-opacity="0.6">${win.page}</text>`;
    pages.push(
      `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:shaper="http://www.shapertools.com/namespaces/shaper" width="${LETTER_W_IN}in" height="${LETTER_H_IN}in" viewBox="0 0 ${LETTER_W_IN} ${LETTER_H_IN}">\n` +
      `<title>${esc(name)} page ${win.page}</title>\n` +
      `<svg id="window" x="${x0}" y="${y0}" width="${fmt(win.w)}" height="${fmt(win.h)}" viewBox="${fmt(minX + win.x)} ${fmt(minY + win.y)} ${fmt(win.w)} ${fmt(win.h)}" overflow="hidden">\n${inner}\n</svg>\n` +
      `<g id="marks">${marks.join('')}${big}${sq}${label}</g>\n</svg>\n`,
    );
  }
  return pages;
}
