// Shared helpers for reading Office Open XML packages (.pptx, .xlsx): a zip of XML parts that
// point at each other through relationship (.rels) files.
import JSZip from "jszip";
import { DOMParser } from "@xmldom/xmldom";

/** A part bigger than this once unzipped is refused, so a small zip can't expand to gigabytes. */
const MAX_PART_BYTES = 50 * 1024 * 1024;

export async function openPackage(data) {
  return { zip: await JSZip.loadAsync(data), cache: new Map() };
}

function entry(pkg, path) {
  const file = pkg.zip.file(path.replace(/^\//, ""));
  if (!file) return null;
  // jszip keeps the declared size on an internal field; check it before inflating.
  const size = (file)._data?.uncompressedSize ?? 0;
  if (size > MAX_PART_BYTES) throw new Error(`Part ${path} is too large to preview.`);
  return file;
}

/** The root element of an XML part, or null when the part isn't there. */
export async function readXml(pkg, path) {
  if (pkg.cache.has(path)) return pkg.cache.get(path);
  const file = entry(pkg, path);
  const root = file ? (new DOMParser().parseFromString(await file.async("string"), "text/xml").documentElement) : null;
  pkg.cache.set(path, root);
  return root;
}

export async function readBinary(pkg, path) {
  const file = entry(pkg, path);
  return file ? file.async("nodebuffer") : null;
}

/** A part's relationships by id, with targets resolved to package paths. */
export async function readRels(pkg, partPath) {
  const dir = partPath.slice(0, partPath.lastIndexOf("/") + 1);
  const relsPath = `${dir}_rels/${partPath.slice(dir.length)}.rels`;
  const root = await readXml(pkg, relsPath);
  const rels = new Map();
  for (const r of kids(root, "Relationship")) {
    const external = r.getAttribute("TargetMode") === "External";
    const target = r.getAttribute("Target") ?? "";
    rels.set(r.getAttribute("Id") ?? "", {
      type: (r.getAttribute("Type") ?? "").split("/").pop() ?? "",
      target: external ? target : resolvePath(dir, target),
      external,
    });
  }
  return rels;
}

/** Joins a relationship target onto the folder of the part that points at it. */
export function resolvePath(dir, target) {
  const parts = (target.startsWith("/") ? target.slice(1) : dir + target).split("/");
  const out = [];
  for (const p of parts) {
    if (p === "..") out.pop();
    else if (p !== "." && p !== "") out.push(p);
  }
  return out.join("/");
}

/** Element children with this local name (namespace prefixes ignored). */
export function kids(el, name) {
  if (!el) return [];
  const out = [];
  for (let n = el.firstChild; n; n = n.nextSibling) {
    if (n.nodeType === 1 && (!name || (n).localName === name)) out.push(n);
  }
  return out;
}

/** The first child with this local name, or a path of them: `kid(sp, "spPr", "xfrm")`. */
export function kid(el, ...path) {
  let cur = el ?? null;
  for (const name of path) {
    cur = kids(cur, name)[0] ?? null;
    if (!cur) return null;
  }
  return cur;
}

/** Every descendant with this local name, in document order. */
export function descendants(el, name, out = []) {
  for (const c of kids(el)) {
    if (c.localName === name) out.push(c);
    descendants(c, name, out);
  }
  return out;
}

/** An attribute by local name, so `r:embed` and `embed` both match. */
export function attr(el, name) {
  if (!el) return null;
  if (el.hasAttribute(name)) return el.getAttribute(name);
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.localName === name) return a.value;
  }
  return null;
}

const REL_NS = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";

/** A relationship id (`r:id`, `r:embed`), which can sit beside a plain `id` on the same element. */
export function relId(el, name = "id") {
  return el?.getAttributeNS(REL_NS, name) || "";
}

export function numAttr(el, name) {
  const v = attr(el, name);
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/** OOXML booleans are "1"/"0" or "true"/"false"; a bare flag element (`<b/>`) is true. */
export function boolAttr(el, name) {
  const v = attr(el, name);
  if (v == null) return null;
  return v === "1" || v === "true" || v === "on";
}

const IMAGE_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  webp: "image/webp",
  svg: "image/svg+xml",
};

/** The image's media type from its extension, or null for formats browsers can't draw (EMF, WMF, TIFF). */
export function imageType(path) {
  return IMAGE_TYPES[path.split(".").pop()?.toLowerCase() ?? ""] ?? null;
}
