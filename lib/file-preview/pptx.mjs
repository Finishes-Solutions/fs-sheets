// v0.15 viewer: ported from AMP's src/lib/preview/pptx.ts (the owner wrote it).
// PowerPoint (.pptx) preview: each slide is a box at the deck's aspect ratio, with its shapes,
// text and pictures placed where the slide XML puts them. Sizes are in container query units
// (cqw, a hundredth of the slide's width), so a slide reads the same at any width.
//
// Placeholders that don't set their own position or text style take them from the slide layout,
// then the slide master, the way PowerPoint does. Charts and diagrams aren't drawn; the slide
// says so instead.
import { attr, boolAttr, imageType, kid, kids, numAttr, openPackage, readBinary, readRels, readXml, relId, } from "./ooxml.mjs";
import { esc, page, DOC_FONT } from "./html.mjs";

/** Everything a shape needs to draw itself: the deck, the part it lives in (for its pictures), and its slide's layout and master. */

const n = (v) => +v.toFixed(3);
const pct = (v, of) => `${n((v / of) * 100)}%`;

// ---------------------------------------------------------------------------
// Colors
// ---------------------------------------------------------------------------

const PRESET_COLORS = {
  black: "000000", white: "FFFFFF", red: "FF0000", green: "008000", blue: "0000FF", yellow: "FFFF00", gray: "808080", grey: "808080",
  darkGray: "A9A9A9", lightGray: "D3D3D3", orange: "FFA500", purple: "800080", navy: "000080", teal: "008080", silver: "C0C0C0", maroon: "800000",
};

function toHsl(r, g, b) {
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h / 6, s, l];
}

function fromHsl(h, s, l) {
  if (s === 0) return [l, l, l];
  const hue = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  return [hue(p, q, h + 1 / 3), hue(p, q, h), hue(p, q, h - 1 / 3)];
}

/** Applies DrawingML color modifiers (lumMod, lumOff, tint, shade, alpha) and returns CSS. */
function withModifiers(hex, el) {
  let [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  let alpha = 1;
  for (const m of kids(el)) {
    const v = (numAttr(m, "val") ?? 100000) / 100000;
    if (m.localName === "lumMod" || m.localName === "lumOff") {
      const [h, s, l] = toHsl(r, g, b);
      [r, g, b] = fromHsl(h, s, Math.min(1, Math.max(0, m.localName === "lumMod" ? l * v : l + v)));
    } else if (m.localName === "tint") [r, g, b] = [r, g, b].map((c) => 1 - (1 - c) * v);
    else if (m.localName === "shade") [r, g, b] = [r, g, b].map((c) => c * v);
    else if (m.localName === "alpha") alpha = v;
  }
  const [R, G, B] = [r, g, b].map((c) => Math.round(Math.min(1, Math.max(0, c)) * 255));
  if (alpha < 1) return `rgba(${R},${G},${B},${n(alpha)})`;
  return `#${[R, G, B].map((c) => c.toString(16).padStart(2, "0")).join("")}`;
}

/** The color inside a fill-like element (solidFill, fillRef, buClr...), as CSS. `ph` stands in for phClr. */
function colorIn(el, deck, ph = null) {
  for (const c of kids(el)) {
    let hex = null;
    if (c.localName === "srgbClr") hex = attr(c, "val");
    else if (c.localName === "sysClr") hex = attr(c, "lastClr");
    else if (c.localName === "prstClr") hex = PRESET_COLORS[attr(c, "val") ?? ""] ?? null;
    else if (c.localName === "scrgbClr")
      hex = ["r", "g", "b"].map((k) => Math.round(((numAttr(c, k) ?? 0) / 100000) * 255).toString(16).padStart(2, "0")).join("");
    else if (c.localName === "schemeClr") {
      const val = attr(c, "val") ?? "";
      if (val === "phClr") {
        if (ph && /^#[0-9a-f]{6}$/i.test(ph)) hex = ph.slice(1);
      } else hex = deck.theme.get(deck.clrMap[val] ?? val) ?? null;
    }
    if (hex && /^[0-9a-f]{6}$/i.test(hex)) return withModifiers(hex, c);
  }
  return null;
}

// ---------------------------------------------------------------------------
// Fills, lines and geometry
// ---------------------------------------------------------------------------

async function imageClass(ctx, part, blip) {
  const rel = part.rels.get(relId(blip, "embed"));
  if (!rel || rel.external) return null;
  const type = imageType(rel.target);
  if (!type) return null;
  const { deck } = ctx;
  if (!deck.images.has(rel.target)) {
    const data = await readBinary(deck.pkg, rel.target);
    if (!data) return null;
    const cls = `i${deck.images.size}`;
    deck.images.set(rel.target, cls);
    deck.imageCss.push(`.${cls}{background-image:url("data:${type};base64,${data.toString("base64")}")}`);
  }
  return deck.images.get(rel.target);
}

/** Background CSS for a solid, gradient or picture fill; `undefined` when the element sets no fill. */
async function fillCss(ctx, part, el, ph = null) {
  if (kid(el, "noFill")) return null;
  const solid = kid(el, "solidFill");
  if (solid) {
    const c = colorIn(solid, ctx.deck, ph);
    return c ? { css: `background:${c}` } : null;
  }
  const grad = kid(el, "gradFill");
  if (grad) {
    const stops = kids(kid(grad, "gsLst"), "gs")
      .map((gs) => ({ pos: (numAttr(gs, "pos") ?? 0) / 1000, color: colorIn(gs, ctx.deck, ph) }))
      .filter((s) => s.color)
      .sort((a, b) => a.pos - b.pos);
    if (stops.length === 0) return null;
    if (stops.length === 1) return { css: `background:${stops[0].color}` };
    const angle = (numAttr(kid(grad, "lin"), "ang") ?? 0) / 60000 + 90;
    const list = stops.map((s) => `${s.color} ${n(s.pos)}%`).join(",");
    return { css: kid(grad, "path") ? `background:radial-gradient(${list})` : `background:linear-gradient(${n(angle)}deg,${list})` };
  }
  const blipFill = kid(el, "blipFill");
  if (blipFill) {
    const cls = await imageClass(ctx, part, kid(blipFill, "blip"));
    return cls ? { css: "background-size:cover;background-position:center", cls } : null;
  }
  return undefined;
}

function lineCss(ctx, spPr, style) {
  const ln = kid(spPr, "ln");
  if (kid(ln, "noFill")) return null;
  const width = numAttr(ln, "w") ?? 9525;
  const color = colorIn(kid(ln, "solidFill"), ctx.deck);
  if (color) return { color, width };
  if (ln && kid(ln, "gradFill")) return null;
  const ref = kid(style, "lnRef");
  if (ref && (numAttr(ref, "idx") ?? 0) > 0) {
    const c = colorIn(ref, ctx.deck);
    if (c) return { color: c, width };
  }
  return null;
}

/** Simple outlines for common preset shapes; anything else is drawn as its bounding rectangle. */
const CLIP_PATHS = {
  triangle: "polygon(50% 0,100% 100%,0 100%)",
  rtTriangle: "polygon(0 0,100% 100%,0 100%)",
  diamond: "polygon(50% 0,100% 50%,50% 100%,0 50%)",
  parallelogram: "polygon(25% 0,100% 0,75% 100%,0 100%)",
  trapezoid: "polygon(25% 0,75% 0,100% 100%,0 100%)",
  pentagon: "polygon(50% 0,100% 38%,82% 100%,18% 100%,0 38%)",
  hexagon: "polygon(25% 0,75% 0,100% 50%,75% 100%,25% 100%,0 50%)",
  octagon: "polygon(29% 0,71% 0,100% 29%,100% 71%,71% 100%,29% 100%,0 71%,0 29%)",
  homePlate: "polygon(0 0,80% 0,100% 50%,80% 100%,0 100%)",
  chevron: "polygon(0 0,80% 0,100% 50%,80% 100%,0 100%,20% 50%)",
  rightArrow: "polygon(0 25%,60% 25%,60% 0,100% 50%,60% 100%,60% 75%,0 75%)",
  leftArrow: "polygon(100% 25%,40% 25%,40% 0,0 50%,40% 100%,40% 75%,100% 75%)",
  upArrow: "polygon(25% 100%,25% 40%,0 40%,50% 0,100% 40%,75% 40%,75% 100%)",
  downArrow: "polygon(25% 0,25% 60%,0 60%,50% 100%,100% 60%,75% 60%,75% 0)",
};

const LINE_SHAPES = /^(line|straightConnector1|bentConnector\d|curvedConnector\d)$/;

// ---------------------------------------------------------------------------
// Placeholders and text styles
// ---------------------------------------------------------------------------

function phOf(sp) {
  const nv = kids(sp).find((c) => c.localName.startsWith("nv") && c.localName.endsWith("Pr"));
  return kid(nv, "nvPr", "ph");
}

function phType(ph) {
  return attr(ph, "type") ?? (ph ? "body" : null);
}

/** The matching placeholder on a layout or master: by index first, then by type. */
function findPlaceholder(part, ph) {
  if (!part || !ph) return null;
  const shapes = kids(kid(part.root, "cSld", "spTree")).filter((s) => phOf(s));
  const idx = attr(ph, "idx");
  const type = phType(ph);
  const general = (t) => (t === "ctrTitle" ? "title" : t === "subTitle" || t === "obj" ? "body" : t);
  return (
    (idx != null ? shapes.find((s) => attr(phOf(s), "idx") === idx && (type === "body" || general(phType(phOf(s))) === general(type))) : null) ??
    shapes.find((s) => phType(phOf(s)) === type) ??
    shapes.find((s) => general(phType(phOf(s))) === general(type)) ??
    null
 );
}

/** What a placeholder inherits from, nearest first: its layout's placeholder, then the master's. */
function inherited(ctx, sp, isSlide) {
  const ph = phOf(sp);
  if (!ph || !isSlide) return [];
  const fromLayout = findPlaceholder(ctx.layout, ph);
  const fromMaster = findPlaceholder(ctx.master, fromLayout ? phOf(fromLayout) : ph) ?? findPlaceholder(ctx.master, ph);
  return [fromLayout, fromMaster].filter((e) => !!e);
}

function xfrmOf(sp) {
  const props = kids(sp).find((c) => c.localName === "spPr" || c.localName === "grpSpPr");
  const x = kid(props, "xfrm") ?? kid(sp, "xfrm");
  const off = kid(x, "off");
  const ext = kid(x, "ext");
  if (!off || !ext) return null;
  return { x: numAttr(off, "x") ?? 0, y: numAttr(off, "y") ?? 0, w: numAttr(ext, "cx") ?? 0, h: numAttr(ext, "cy") ?? 0 };
}

/** The master text style a placeholder type uses. */
function masterTextStyle(ctx, type) {
  const styles = kid(ctx.master?.root, "txStyles");
  if (!type) return null;
  if (type === "title" || type === "ctrTitle") return kid(styles, "titleStyle");
  if (type === "body" || type === "subTitle" || type === "obj") return kid(styles, "bodyStyle");
  return kid(styles, "otherStyle");
}

function textSources(ctx, sp, chain) {
  const own = kid(sp, "txBody");
  const type = phType(phOf(sp));
  const lists = [kid(own, "lstStyle"), ...chain.map((s) => kid(s, "txBody", "lstStyle"))];
  if (type) lists.push(masterTextStyle(ctx, type));
  lists.push(ctx.deck.defaultText);
  const bodyPrs = [kid(own, "bodyPr"), ...chain.map((s) => kid(s, "txBody", "bodyPr"))].filter((e) => !!e);
  const autofit = bodyPrs.map((b) => kid(b, "normAutofit")).find(Boolean) ?? null;
  return {
    lists: lists.filter((e) => !!e),
    fontColor: colorIn(kid(sp, "style", "fontRef"), ctx.deck),
    bodyPrs,
    scale: (numAttr(autofit, "fontScale") ?? 100000) / 100000,
    spacingCut: (numAttr(autofit, "lnSpcReduction") ?? 0) / 100000,
  };
}

// ---------------------------------------------------------------------------
// Text
// ---------------------------------------------------------------------------

const ptToCqw = (deck, pt) => n(((pt * 12700) / deck.width) * 100);
const emuToCqw = (deck, emu) => n((emu / deck.width) * 100);

function fontFamily(deck, typeface) {
  let face = typeface;
  if (face === "+mj-lt") face = deck.fonts.major;
  else if (face === "+mn-lt") face = deck.fonts.minor;
  face = face?.replace(/[^\w .-]/g, "").trim() || null;
  if (face === "Calibri") face = "Doc Sans";
  else if (face === "Calibri Light") face = "Doc Sans Light";
  return face ? `"${face}",` : "";
}

function renderParagraphs(ctx, part, txBody, src) {
  const { deck } = ctx;
  const out = [];
  const counters = new Map();
  for (const p of kids(txBody, "p")) {
    const pPr = kid(p, "pPr");
    const level = Math.min(9, (numAttr(pPr, "lvl") ?? 0) + 1);
    const pPrs = [pPr, ...src.lists.map((l) => kid(l, `lvl${level}pPr`))].filter((e) => !!e);
    const pAttr = (name) => pPrs.map((e) => attr(e, name)).find((v) => v != null) ?? null;
    const pKid = (...names) => pPrs.map((e) => kids(e).find((c) => names.includes(c.localName))).find(Boolean) ?? null;
    const defRPrs = pPrs.map((e) => kid(e, "defRPr")).filter((e) => !!e);

    const runStyle = (rPr) => {
      const rPrs = [rPr, ...defRPrs].filter((e) => !!e);
      const rAttr = (name) => rPrs.map((e) => attr(e, name)).find((v) => v != null) ?? null;
      const size = (Number(rAttr("sz") ?? 1800) / 100) * src.scale;
      const fill = rPrs.map((e) => kid(e, "solidFill")).find(Boolean) ?? null;
      // A run's own color wins, then the shape's style color, then inherited text styles.
      const color = colorIn(kid(rPr, "solidFill"), deck) ?? src.fontColor ?? colorIn(fill, deck);
      const css = [`font-size:${ptToCqw(deck, size)}cqw`];
      if (color) css.push(`color:${color}`);
      const b = rAttr("b");
      if (b === "1" || b === "true") css.push("font-weight:700");
      const i = rAttr("i");
      if (i === "1" || i === "true") css.push("font-style:italic");
      const deco = [rAttr("u") && rAttr("u") !== "none" ? "underline" : "", rAttr("strike") && rAttr("strike") !== "noStrike" ? "line-through" : ""].filter(Boolean);
      if (deco.length) css.push(`text-decoration:${deco.join(" ")}`);
      if (rAttr("cap") === "all") css.push("text-transform:uppercase");
      else if (rAttr("cap") === "small") css.push("font-variant:small-caps");
      const baseline = Number(rAttr("baseline") ?? 0);
      if (baseline) css.push(`vertical-align:${baseline > 0 ? "super" : "sub"};font-size:${ptToCqw(deck, size * 0.7)}cqw`);
      const face = fontFamily(deck, rPrs.map((e) => attr(kid(e, "latin"), "typeface")).find(Boolean) ?? null);
      if (face) css.push(`font-family:${face}system-ui,sans-serif`);
      return { css: css.join(";"), size };
    };

    let html = "";
    let firstSize = null;
    for (const r of kids(p)) {
      if (r.localName === "br") html += "<br>";
      else if (r.localName === "r" || r.localName === "fld") {
        const rPr = kid(r, "rPr");
        const { css, size } = runStyle(rPr);
        firstSize ??= size;
        let text = esc(kid(r, "t")?.textContent ?? "");
        if (r.localName === "fld" && attr(r, "type") === "slidenum") text = String(ctx.slideNumber);
        const link = part.rels.get(relId(kid(rPr, "hlinkClick")));
        if (link?.external && /^(https?:|mailto:)/i.test(link.target)) text = `<a href="${esc(link.target)}" rel="noopener noreferrer">${text}</a>`;
        html += `<span style="${css}">${text}</span>`;
      }
    }
    const endSize = runStyle(kid(p, "endParaRPr")).size;
    const size = firstSize ?? endSize;
    if (!html) html = "&#8203;";

    const css = [`font-size:${ptToCqw(deck, size)}cqw`];
    const algn = pAttr("algn");
    if (algn) css.push(`text-align:${{ l: "left", ctr: "center", r: "right", just: "justify", dist: "justify" }[algn] ?? "left"}`);
    const marL = Number(pAttr("marL") ?? 0);
    const indent = Number(pAttr("indent") ?? 0);
    if (marL) css.push(`padding-left:${emuToCqw(deck, marL)}cqw`);
    const lnSpc = pKid("lnSpc");
    const lnPct = numAttr(kid(lnSpc, "spcPct"), "val");
    const lnPts = numAttr(kid(lnSpc, "spcPts"), "val");
    if (lnPts) css.push(`line-height:${ptToCqw(deck, lnPts / 100)}cqw`);
    else css.push(`line-height:${n(Math.max(0.6, ((lnPct ?? 100000) / 100000 - src.spacingCut) * 1.2))}`);
    for (const [k, prop] of [["spcBef", "margin-top"], ["spcAft", "margin-bottom"]]) {
      const spc = pKid(k);
      const pts = numAttr(kid(spc, "spcPts"), "val");
      const pc = numAttr(kid(spc, "spcPct"), "val");
      if (pts) css.push(`${prop}:${ptToCqw(deck, pts / 100)}cqw`);
      else if (pc) css.push(`${prop}:${n(pc / 100000)}em`);
    }

    // Bullets hang in the indent, as in PowerPoint.
    const bullet = pKid("buNone", "buChar", "buAutoNum", "buBlip");
    let mark = "";
    if (bullet?.localName === "buChar" || bullet?.localName === "buAutoNum") {
      let text;
      if (bullet.localName === "buChar") text = esc(attr(bullet, "char") ?? "•");
      else {
        const count = (counters.get(level) ?? (numAttr(bullet, "startAt") ?? 1) - 1) + 1;
        counters.set(level, count);
        const scheme = attr(bullet, "type") ?? "arabicPeriod";
        const label = scheme.startsWith("alphaLc") ? String.fromCharCode(96 + ((count - 1) % 26) + 1) : scheme.startsWith("alphaUc") ? String.fromCharCode(64 + ((count - 1) % 26) + 1) : String(count);
        text = label + (scheme.endsWith("ParenR") ? ")" : scheme.endsWith("ParenBoth") ? ")" : ".");
        if (scheme.endsWith("ParenBoth")) text = `(${text}`;
      }
      const color = colorIn(pKid("buClr"), deck);
      const width = indent < 0 ? `display:inline-block;width:${emuToCqw(deck, -indent)}cqw;margin-left:${emuToCqw(deck, indent)}cqw` : "margin-right:.4em";
      mark = `<span style="${width}${color ? `;color:${color}` : ""}">${text}</span>`;
    }
    if (bullet?.localName !== "buChar" && bullet?.localName !== "buAutoNum") counters.delete(level);
    if (!mark && indent) css.push(`text-indent:${emuToCqw(deck, indent)}cqw`);
    out.push(`<p style="${css.join(";")}">${mark}${html}</p>`);
  }
  return out.join("");
}

function textBox(ctx, part, sp, src) {
  const txBody = kid(sp, "txBody");
  if (!txBody || kids(txBody, "p").every((p) => !kids(p).some((c) => c.localName === "r" || c.localName === "fld"))) return "";
  const bodyAttr = (name) => src.bodyPrs.map((b) => attr(b, name)).find((v) => v != null) ?? null;
  const inset = (name, fallback) => emuToCqw(ctx.deck, Number(bodyAttr(name) ?? fallback));
  const anchor = { t: "flex-start", ctr: "center", b: "flex-end" }[bodyAttr("anchor") ?? "t"] ?? "flex-start";
  const css = [`padding:${inset("tIns", 45720)}cqw ${inset("rIns", 91440)}cqw ${inset("bIns", 45720)}cqw ${inset("lIns", 91440)}cqw`, `justify-content:${anchor}`];
  if (bodyAttr("wrap") === "none") css.push("white-space:nowrap");
  return `<div class="tx" style="${css.join(";")}">${renderParagraphs(ctx, part, txBody, src)}</div>`;
}

// ---------------------------------------------------------------------------
// Shapes
// ---------------------------------------------------------------------------

function place(deck, b, rot = 0) {
  const css = [`left:${pct(b.x, deck.width)}`, `top:${pct(b.y, deck.height)}`, `width:${pct(b.w, deck.width)}`, `height:${pct(b.h, deck.height)}`];
  if (rot) css.push(`transform:rotate(${n(rot / 60000)}deg)`);
  return css;
}

function lineSvg(deck, b, flipH, flipV, line) {
  const [x1, x2] = flipH ? [b.x + b.w, b.x] : [b.x, b.x + b.w];
  const [y1, y2] = flipV ? [b.y + b.h, b.y] : [b.y, b.y + b.h];
  return `<svg class="ln" viewBox="0 0 ${deck.width} ${deck.height}" preserveAspectRatio="none"><line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${line.color}" stroke-width="${Math.max(line.width, deck.width / 1500)}"/></svg>`;
}

async function renderShape(ctx, part, sp, map, isSlide) {
  const { deck } = ctx;
  const name = sp.localName;
  if (name === "grpSp") {
    const props = kid(sp, "grpSpPr", "xfrm");
    const off = kid(props, "off");
    const ext = kid(props, "ext");
    const chOff = kid(props, "chOff");
    const chExt = kid(props, "chExt");
    let inner = map;
    if (off && ext && chOff && chExt) {
      const sx = (numAttr(ext, "cx") ?? 1) / ((numAttr(chExt, "cx") ?? 1) || 1);
      const sy = (numAttr(ext, "cy") ?? 1) / ((numAttr(chExt, "cy") ?? 1) || 1);
      const [ox, oy, cx, cy] = [numAttr(off, "x") ?? 0, numAttr(off, "y") ?? 0, numAttr(chOff, "x") ?? 0, numAttr(chOff, "y") ?? 0];
      inner = (b) => map({ x: ox + (b.x - cx) * sx, y: oy + (b.y - cy) * sy, w: b.w * sx, h: b.h * sy });
    }
    const parts = await Promise.all(kids(sp).map((c) => renderShape(ctx, part, c, inner, isSlide)));
    return parts.join("");
  }
  if (!["sp", "pic", "cxnSp", "graphicFrame"].includes(name)) return "";
  // Placeholders on layouts and masters are prompts ("Click to add title"), not content.
  if (!isSlide && phOf(sp)) return "";

  const chain = inherited(ctx, sp, isSlide);
  const own = xfrmOf(sp);
  const raw = own ?? chain.map(xfrmOf).find(Boolean);
  if (!raw) return "";
  const box = map(raw);
  const spPr = kid(sp, "spPr");
  const xfrm = kid(spPr, "xfrm") ?? kid(sp, "xfrm");
  const rot = numAttr(xfrm, "rot") ?? 0;
  const style = kid(sp, "style");

  if (name === "graphicFrame") {
    const data = kid(sp, "graphic", "graphicData");
    const uri = attr(data, "uri") ?? "";
    const tbl = kid(data, "tbl");
    if (tbl) return `<div class="sp" style="${place(deck, box).join(";")}">${renderTable(ctx, part, tbl, box)}</div>`;
    const what = uri.endsWith("/chart") ? "Chart" : uri.endsWith("/diagram") ? "Diagram" : "Object";
    ctx.leftOut.add(what.toLowerCase());
    return `<div class="sp missing" style="${place(deck, box).join(";")}"><span>${what}</span></div>`;
  }

  const geom = attr(kid(spPr, "prstGeom"), "prst") ?? (chain.map((s) => attr(kid(s, "spPr", "prstGeom"), "prst")).find(Boolean) || "rect");
  const line = lineCss(ctx, spPr, style);
  if (name === "cxnSp" || LINE_SHAPES.test(geom)) {
    return line ? lineSvg(deck, box, boolAttr(xfrm, "flipH") ?? false, boolAttr(xfrm, "flipV") ?? false, line) : "";
  }

  const css = place(deck, box, rot);
  const classes = ["sp"];
  if (name === "pic") {
    const blipFill = kid(sp, "blipFill");
    const cls = await imageClass(ctx, part, kid(blipFill, "blip"));
    if (!cls) {
      ctx.leftOut.add("picture");
      return `<div class="sp missing" style="${css.join(";")}"><span>Picture</span></div>`;
    }
    classes.push("pic", cls);
    const crop = kid(blipFill, "srcRect");
    const [l, t, r, b] = ["l", "t", "r", "b"].map((k) => (numAttr(crop, k) ?? 0) / 100000);
    if (l || t || r || b) {
      css.push(`background-size:${n(100 / (1 - l - r || 1))}% ${n(100 / (1 - t - b || 1))}%`);
      css.push(`background-position:${l + r ? n((l / (l + r)) * 100) : 0}% ${t + b ? n((t / (t + b)) * 100) : 0}%`);
    }
  } else {
    let fill = await fillCss(ctx, part, spPr);
    if (fill === undefined) for (const s of chain) if ((fill = await fillCss(ctx, part, kid(s, "spPr"))) !== undefined) break;
    if (fill === undefined) {
      const ref = kid(style, "fillRef");
      const c = ref && (numAttr(ref, "idx") ?? 0) > 0 ? colorIn(ref, deck) : null;
      fill = c ? { css: `background:${c}` } : null;
    }
    if (fill) {
      css.push(fill.css);
      if (fill.cls) classes.push(fill.cls);
    }
  }
  const clip = CLIP_PATHS[geom];
  if (clip) css.push(`clip-path:${clip}`);
  else if (line) css.push(`border:max(1px,${emuToCqw(deck, line.width)}cqw) solid ${line.color}`);
  if (geom === "ellipse") css.push("border-radius:50%");
  else if (geom === "roundRect") css.push(`border-radius:${emuToCqw(deck, Math.min(box.w, box.h) * 0.1667)}cqw`);

  const text = name === "sp" ? textBox(ctx, part, sp, textSources(ctx, sp, chain)) : "";
  return `<div class="${classes.join(" ")}" style="${css.join(";")}">${text}</div>`;
}

function renderTable(ctx, part, tbl, box) {
  const { deck } = ctx;
  const cols = kids(kid(tbl, "tblGrid"), "gridCol").map((c) => numAttr(c, "w") ?? 0);
  const total = cols.reduce((a, b) => a + b, 0) || 1;
  const tblPr = kid(tbl, "tblPr");
  // Tables without their own cell fills get the default table look: an accent header and banded rows.
  const theme = deck.theme.get("accent1") ?? "";
  const accent = /^[0-9a-f]{6}$/i.test(theme) ? theme : "4472C4";
  const firstRow = boolAttr(tblPr, "firstRow") ?? false;
  const banded = boolAttr(tblPr, "bandRow") ?? false;
  const src = { lists: [ctx.deck.defaultText].filter((e) => !!e), fontColor: null, bodyPrs: [], scale: 1, spacingCut: 0 };
  const rows = kids(tbl, "tr").map((tr, ri) => {
    const cells = kids(tr, "tc")
      .filter((tc) => !boolAttr(tc, "hMerge") && !boolAttr(tc, "vMerge"))
      .map((tc) => {
        const tcPr = kid(tc, "tcPr");
        const css = [];
        const header = firstRow && ri === 0;
        const fill = colorIn(kid(tcPr, "solidFill"), deck);
        if (fill) css.push(`background:${fill}`);
        else if (header) css.push(`background:#${accent};color:#fff;font-weight:700`);
        else if (banded) css.push(`background:#${accent}${(ri - (firstRow ? 1 : 0)) % 2 === 0 ? "33" : "1a"}`);
        const pad = [numAttr(tcPr, "marT") ?? 45720, numAttr(tcPr, "marR") ?? 91440, numAttr(tcPr, "marB") ?? 45720, numAttr(tcPr, "marL") ?? 91440];
        css.push(`padding:${pad.map((p) => `${emuToCqw(deck, p)}cqw`).join(" ")}`);
        const span = `${(numAttr(tc, "gridSpan") ?? 1) > 1 ? ` colspan="${numAttr(tc, "gridSpan")}"` : ""}${(numAttr(tc, "rowSpan") ?? 1) > 1 ? ` rowspan="${numAttr(tc, "rowSpan")}"` : ""}`;
        const cellSrc = header && !fill ? { ...src, fontColor: "#ffffff" } : src;
        return `<td${span} style="${css.join(";")}">${renderParagraphs(ctx, part, kid(tc, "txBody"), cellSrc)}</td>`;
      });
    return `<tr style="height:${pct(numAttr(tr, "h") ?? 0, box.h)}">${cells.join("")}</tr>`;
  });
  return `<table class="tbl"><colgroup>${cols.map((w) => `<col style="width:${pct(w, total)}">`).join("")}</colgroup>${rows.join("")}</table>`;
}

// ---------------------------------------------------------------------------
// Slides
// ---------------------------------------------------------------------------

async function loadPart(pkg, path) {
  if (!path) return null;
  const root = await readXml(pkg, path);
  return root ? { path, root, rels: await readRels(pkg, path) } : null;
}

const relOfType = (part, type) => [...(part?.rels.values() ?? [])].find((r) => r.type === type)?.target;

async function background(ctx) {
  for (const part of [ctx.part, ctx.layout, ctx.master]) {
    const bg = kid(part?.root, "cSld", "bg");
    if (!bg || !part) continue;
    const fill = await fillCss(ctx, part, kid(bg, "bgPr"));
    if (fill) return fill;
    const ref = kid(bg, "bgRef");
    const c = colorIn(ref, ctx.deck);
    if (c) return { css: `background:${c}` };
  }
  return { css: "background:#fff" };
}

async function renderSlide(deck, path, number) {
  const part = await loadPart(deck.pkg, path);
  if (!part) return "";
  const layout = await loadPart(deck.pkg, relOfType(part, "slideLayout"));
  const master = await loadPart(deck.pkg, relOfType(layout, "slideMaster"));
  const leftOut = new Set();
  const identity = (b) => b;
  const shapes = [];
  const showMaster = attr(part.root, "showMasterSp") !== "0" && attr(layout?.root, "showMasterSp") !== "0";
  // Decorations on the master and layout (logos, bars) sit under the slide's own shapes.
  for (const [p, show] of [[master, showMaster], [layout, attr(part.root, "showMasterSp") !== "0"], [part, true]]) {
    if (!p || !show) continue;
    const ctx = { deck, part: p, layout, master, slideNumber: number, leftOut };
    for (const sp of kids(kid(p.root, "cSld", "spTree"))) shapes.push(await renderShape(ctx, p, sp, identity, p === part));
  }
  const bg = await background({ deck, part, layout, master, slideNumber: number, leftOut });
  const hidden = attr(part.root, "show") === "0";
  const note = leftOut.size
    ? `<p class="slide-note">This slide has ${[...leftOut].map((w) => `a ${w}`).join(" and ")} the preview doesn't draw. Download the file to see ${leftOut.size > 1 ? "them" : "it"}.</p>`
    : "";
  return `<figure class="slide-wrap"><figcaption>Slide ${number}${hidden ? " · Hidden" : ""}</figcaption><div class="slide${bg.cls ? ` ${bg.cls}` : ""}" style="${bg.css}">${shapes.join("")}</div>${note}</figure>`;
}

const CSS = `
.deck{max-width:1040px;margin:0 auto;padding:20px 20px 48px}
.slide-wrap{margin:0 0 28px}
.slide-wrap figcaption{font-size:12px;color:#a3a3a3;margin:0 0 8px;letter-spacing:.01em}
.slide{position:relative;overflow:hidden;container-type:inline-size;box-shadow:0 1px 3px rgba(0,0,0,.35),0 10px 30px rgba(0,0,0,.3);border-radius:3px;color:#000;font-family:${DOC_FONT};line-height:1.2}
.sp{position:absolute;background-repeat:no-repeat}
.pic{background-size:100% 100%}
.tx{position:absolute;inset:0;display:flex;flex-direction:column;overflow-wrap:break-word}
.tx p{margin:0}
.tx a,.tbl a{color:inherit}
.ln{position:absolute;inset:0;width:100%;height:100%;overflow:visible;pointer-events:none}
.missing{display:flex;align-items:center;justify-content:center;border:1px dashed #a3a3a3;background:repeating-linear-gradient(45deg,#f5f5f5,#f5f5f5 8px,#ededed 8px,#ededed 16px);color:#555;font-size:1.6cqw}
.tbl{width:100%;height:100%;border-collapse:collapse;table-layout:fixed}
.tbl td{border:1px solid #fff;vertical-align:top;background:#e9ecf3}
.tbl td p{margin:0}
.slide-note{margin:8px 0 0;font-size:12px;color:#bdbdbd}
`;

export async function pptxToHtml(data, title) {
  const pkg = await openPackage(data);
  const presentation = await readXml(pkg, "ppt/presentation.xml");
  if (!presentation) throw new Error("Not a presentation.");
  const rels = await readRels(pkg, "ppt/presentation.xml");
  const size = kid(presentation, "sldSz");
  const width = numAttr(size, "cx") ?? 12192000;
  const height = numAttr(size, "cy") ?? 6858000;
  const slides = kids(kid(presentation, "sldIdLst"), "sldId")
    .map((s) => rels.get(relId(s)))
    .filter((r) => !!r && r.type === "slide")
    .map((r) => r.target);

  // Theme colors and fonts come from the first master's theme; decks almost always have one.
  const firstMaster = await loadPart(pkg, [...rels.values()].find((r) => r.type === "slideMaster")?.target);
  const themeRoot = await readXml(pkg, relOfType(firstMaster, "theme") ?? "ppt/theme/theme1.xml");
  const elements = kid(themeRoot, "themeElements");
  const theme = new Map();
  for (const c of kids(kid(elements, "clrScheme"))) {
    const v = attr(kid(c, "srgbClr"), "val") ?? attr(kid(c, "sysClr"), "lastClr");
    if (v) theme.set(c.localName, v);
  }
  const clrMap = { bg1: "lt1", tx1: "dk1", bg2: "lt2", tx2: "dk2" };
  const mapEl = kid(firstMaster?.root, "clrMap");
  for (const k of Object.keys(clrMap)) clrMap[k] = attr(mapEl, k) ?? clrMap[k];
  const fontScheme = kid(elements, "fontScheme");

  const deck = {
    pkg,
    width,
    height,
    theme,
    fonts: { major: attr(kid(fontScheme, "majorFont", "latin"), "typeface"), minor: attr(kid(fontScheme, "minorFont", "latin"), "typeface") },
    clrMap,
    defaultText: kid(presentation, "defaultTextStyle"),
    images: new Map(),
    imageCss: [],
  };
  const rendered = [];
  for (const [i, path] of slides.entries()) rendered.push(await renderSlide(deck, path, i + 1));
  // A whole slide fits in the frame's height: on a wide screen the deck narrows rather than crop.
  const ratio = `.slide{aspect-ratio:${width}/${height}}.deck{max-width:min(1040px,calc((100vh - 110px) * ${n(width / height)} + 32px))}`;
  const body = rendered.length ? rendered.join("") : `<p class="slide-wrap">This presentation has no slides.</p>`;
  return page(title, CSS + ratio + deck.imageCss.join(""), `<main class="deck">${body}</main>`);
}
