// v0.15 viewer: ported from AMP's src/lib/preview/xlsx.ts (the owner wrote it).
// Excel (.xlsx) preview: every visible sheet as a grid, one tab each (switched with CSS, no
// script). Cells show their stored value with their number format; formulas show the value
// Excel last calculated.
import { attr, boolAttr, kid, kids, numAttr, openPackage, readRels, readXml, relId, } from "./ooxml.mjs";
import { cssColor, esc, page } from "./html.mjs";

export const MAX_ROWS = 2000;
export const MAX_COLS = 100;

const PLAIN = { numFmt: "General", bold: false, italic: false, underline: false, color: null, fill: null, align: null, wrap: false };

/** Excel's built-in number formats, by id. */
const BUILTIN_FORMATS = {
  0: "General", 1: "0", 2: "0.00", 3: "#,##0", 4: "#,##0.00", 9: "0%", 10: "0.00%", 11: "0.00E+00", 12: "# ?/?", 13: "# ??/??",
  14: "m/d/yyyy", 15: "d-mmm-yy", 16: "d-mmm", 17: "mmm-yy", 18: "h:mm AM/PM", 19: "h:mm:ss AM/PM", 20: "h:mm", 21: "h:mm:ss", 22: "m/d/yyyy h:mm",
  37: "#,##0;(#,##0)", 38: "#,##0;[Red](#,##0)", 39: "#,##0.00;(#,##0.00)", 40: "#,##0.00;[Red](#,##0.00)", 45: "mm:ss", 46: "[h]:mm:ss", 47: "mm:ss.0", 48: "##0.0E+0", 49: "@",
};

/** ARGB ("FF1F4E79") to a CSS-safe hex, or null for theme and indexed colors we don't map. */
function argb(el) {
  const v = attr(el, "rgb");
  return v && /^[0-9a-f]{8}$/i.test(v) ? v.slice(2) : null;
}

async function readStyles(pkg) {
  const root = await readXml(pkg, "xl/styles.xml");
  if (!root) return [];
  const formats = new Map();
  for (const f of kids(kid(root, "numFmts"), "numFmt")) formats.set(numAttr(f, "numFmtId") ?? -1, attr(f, "formatCode") ?? "General");
  const fonts = kids(kid(root, "fonts"), "font").map((f) => ({
    bold: !!kid(f, "b") && boolAttr(kid(f, "b"), "val") !== false,
    italic: !!kid(f, "i") && boolAttr(kid(f, "i"), "val") !== false,
    underline: !!kid(f, "u") && attr(kid(f, "u"), "val") !== "none",
    color: argb(kid(f, "color")),
  }));
  const fills = kids(kid(root, "fills"), "fill").map((f) => {
    const pattern = kid(f, "patternFill");
    return attr(pattern, "patternType") === "solid" ? argb(kid(pattern, "fgColor")) : null;
  });
  return kids(kid(root, "cellXfs"), "xf").map((xf) => {
    const id = numAttr(xf, "numFmtId") ?? 0;
    const font = fonts[numAttr(xf, "fontId") ?? 0];
    const align = kid(xf, "alignment");
    return {
      numFmt: formats.get(id) ?? BUILTIN_FORMATS[id] ?? "General",
      bold: font?.bold ?? false,
      italic: font?.italic ?? false,
      underline: font?.underline ?? false,
      color: font?.color ?? null,
      fill: fills[numAttr(xf, "fillId") ?? 0] ?? null,
      align: attr(align, "horizontal"),
      wrap: boolAttr(align, "wrapText") ?? false,
    };
  });
}

/** The text of a shared string or inline string: its runs, without phonetic hints. */
function stringText(si) {
  if (!si) return "";
  let out = "";
  for (const c of kids(si)) {
    if (c.localName === "t") out += c.textContent ?? "";
    else if (c.localName === "r") out += kid(c, "t")?.textContent ?? "";
  }
  return out;
}

export function columnName(index) {
  let s = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

/** "B12" → [row 11, col 1], zero based. */
export function parseRef(ref) {
  const m = /^\$?([A-Z]{1,3})\$?(\d+)$/i.exec(ref);
  if (!m) return null;
  let col = 0;
  for (const ch of m[1].toUpperCase()) col = col * 26 + (ch.charCodeAt(0) - 64);
  return [Number(m[2]) - 1, col - 1];
}

// ---------------------------------------------------------------------------
// Number formats
// ---------------------------------------------------------------------------

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

/** Splits a format section into literal text and format tokens. */
function tokenize(section) {
  const tokens = [];
  const re = /"([^"]*)"|\\(.)|_.|\*.|\[\$([^\]-]*)[^\]]*\]|\[(h+|m+|s+)\]|\[[^\]]*\]|(yyyy|yy|mmmmm|mmmm|mmm|mm|m|dddd|ddd|dd|d|hh|h|ss|s|AM\/PM|am\/pm|A\/P|a\/p|\.0+)|([0#?,.]+(?:E[+-][0#]+)?)|(.)/gi;
  for (let m; (m = re.exec(section));) {
    if (m[1] !== undefined) tokens.push({ lit: m[1] });
    else if (m[2] !== undefined) tokens.push({ lit: m[2] });
    else if (m[0][0] === "_") tokens.push({ lit: " " });
    else if (m[0][0] === "*") continue;
    else if (m[3] !== undefined) tokens.push({ lit: m[3] });
    else if (m[4] !== undefined) tokens.push({ tok: `[${m[4].toLowerCase()}]` });
    else if (m[0][0] === "[") continue; // [Red], [>=100] and other conditions
    else if (m[5] !== undefined) tokens.push({ tok: m[5] });
    else if (m[6] !== undefined) tokens.push({ tok: m[6] });
    else tokens.push({ lit: m[7] });
  }
  return tokens;
}

const isDateToken = (t) => /^(y+|m+|d+|h+|s+|am\/pm|a\/p|\[[hms]+\]|\.0+)$/i.test(t);

function serialToDate(serial, date1904) {
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  return new Date(epoch + Math.round(serial * 86_400_000));
}

const pad = (n, w = 2) => String(n).padStart(w, "0");

function formatDate(serial, tokens, date1904) {
  const d = serialToDate(serial, date1904);
  const ampm = tokens.some((t) => t.tok && /^(am\/pm|a\/p)$/i.test(t.tok));
  const hours = d.getUTCHours();
  let out = "";
  tokens.forEach((t, i) => {
    if (t.lit !== undefined) return (out += t.lit);
    const tok = t.tok;
    const lower = tok.toLowerCase();
    // "m" is minutes right after an hour or right before seconds, months otherwise.
    const prev = tokens.slice(0, i).reverse().find((x) => x.tok)?.tok?.toLowerCase() ?? "";
    const next = tokens.slice(i + 1).find((x) => x.tok)?.tok?.toLowerCase() ?? "";
    const minutes = (lower === "m" || lower === "mm") && (/^h|\[h/.test(prev) || /^s|\[s/.test(next));
    if (minutes) out += lower === "mm" ? pad(d.getUTCMinutes()) : d.getUTCMinutes();
    else if (lower === "yyyy") out += d.getUTCFullYear();
    else if (lower === "yy") out += pad(d.getUTCFullYear() % 100);
    else if (lower === "mmmmm") out += MONTHS[d.getUTCMonth()][0];
    else if (lower === "mmmm") out += MONTHS[d.getUTCMonth()];
    else if (lower === "mmm") out += MONTHS[d.getUTCMonth()].slice(0, 3);
    else if (lower === "mm") out += pad(d.getUTCMonth() + 1);
    else if (lower === "m") out += d.getUTCMonth() + 1;
    else if (lower === "dddd") out += DAYS[d.getUTCDay()];
    else if (lower === "ddd") out += DAYS[d.getUTCDay()].slice(0, 3);
    else if (lower === "dd") out += pad(d.getUTCDate());
    else if (lower === "d") out += d.getUTCDate();
    else if (lower === "hh" || lower === "h") {
      const h = ampm ? hours % 12 || 12 : hours;
      out += lower === "hh" ? pad(h) : h;
    } else if (lower === "ss") out += pad(d.getUTCSeconds());
    else if (lower === "s") out += d.getUTCSeconds();
    else if (lower === "am/pm") out += hours < 12 ? "AM" : "PM";
    else if (lower === "a/p") out += hours < 12 ? "A" : "P";
    else if (lower === "[h]") out += Math.floor(serial * 24);
    else if (lower === "[m]" || lower === "[mm]") out += Math.floor(serial * 1440);
    else if (lower === "[s]" || lower === "[ss]") out += Math.floor(serial * 86400);
    else if (lower.startsWith(".0")) out += (d.getUTCMilliseconds() / 1000).toFixed(lower.length - 1).slice(1);
    else out += tok;
  });
  return out;
}

function formatGeneral(v) {
  if (Number.isInteger(v) && Math.abs(v) < 1e11) return String(v);
  if (Math.abs(v) >= 1e11 || (v !== 0 && Math.abs(v) < 1e-9)) return v.toExponential(5).replace(/\.?0+e/, "E").replace(/E([+-])(\d)$/, "E$10$2").toUpperCase();
  return String(Number(v.toPrecision(10)));
}

function formatDigits(v, pattern, percent) {
  if (percent) v *= 100;
  const exp = /E([+-])([0#]+)$/i.exec(pattern);
  const [intPart, decPart = ""] = pattern.replace(/E[+-][0#]+$/i, "").split(".");
  const decimals = decPart.replace(/[^0#?]/g, "").length;
  const minDecimals = decPart.replace(/[^0]/g, "").length;
  if (exp) {
    const [m, e] = v.toExponential(decimals).split("e");
    const n = Math.abs(Number(e));
    return `${m}E${Number(e) < 0 ? "-" : exp[1] === "+" ? "+" : ""}${String(n).padStart(exp[2].length, "0")}`;
  }
  // A trailing comma divides by a thousand per comma ("#,##0," shows thousands).
  const scale = /,+$/.exec(intPart)?.[0].length ?? 0;
  v /= 1000 ** scale;
  const grouped = intPart.slice(0, intPart.length - scale).includes(",");
  let s = v.toLocaleString("en-US", { minimumFractionDigits: minDecimals, maximumFractionDigits: decimals, useGrouping: grouped });
  const minInt = intPart.replace(/[^0]/g, "").length;
  if (minInt === 0 && /^-?0\./.test(s)) s = s.replace(/^(-?)0\./, "$1.");
  return s;
}

/** A number as Excel would show it with this format code. Covers the common cases, not every one. */
export function formatNumber(v, code, date1904 = false) {
  if (!code || /^general$/i.test(code) || code === "@") return formatGeneral(v);
  const sections = code.split(/;(?=(?:[^"]*"[^"]*")*[^"]*$)/);
  let section = sections[0];
  let value = v;
  let sign = "";
  if (v < 0 && sections[1] !== undefined && sections[1] !== "") {
    section = sections[1];
    value = -v;
  } else if (v === 0 && sections[2] !== undefined && sections[2] !== "") section = sections[2];
  else if (v < 0) {
    sign = "-";
    value = -v;
  }
  if (/^general$/i.test(section.trim())) return sign + formatGeneral(value);
  const tokens = tokenize(section);
  if (tokens.some((t) => t.tok && isDateToken(t.tok) && !t.tok.startsWith(".")) && value >= 0) return sign + formatDate(value, tokens, date1904);
  const percent = tokens.some((t) => t.lit === "%");
  let out = "";
  let placed = false;
  for (const t of tokens) {
    if (t.lit !== undefined) out += t.lit;
    else if (!placed && /[0#?]/.test(t.tok)) {
      out += formatDigits(value, t.tok, percent);
      placed = true;
    } else if (!/^[.,]+$/.test(t.tok)) out += t.tok;
  }
  if (!placed) return sign + out + formatGeneral(value);
  return sign + out;
}

// ---------------------------------------------------------------------------
// Sheets
// ---------------------------------------------------------------------------

async function readSheet(pkg, path, name, strings, styles, date1904) {
  const root = await readXml(pkg, path);
  const cells = new Map();
  let rows = 0;
  let cols = 0;
  let truncated = false;
  let rowIndex = -1;
  for (const row of kids(kid(root, "sheetData"), "row")) {
    rowIndex = (numAttr(row, "r") ?? rowIndex + 2) - 1;
    if (rowIndex >= MAX_ROWS) {
      truncated = true;
      break;
    }
    let colIndex = -1;
    for (const c of kids(row, "c")) {
      colIndex = parseRef(attr(c, "r") ?? "")?.[1] ?? colIndex + 1;
      if (colIndex >= MAX_COLS) {
        truncated = true;
        continue;
      }
      const t = attr(c, "t") ?? "n";
      const v = kid(c, "v")?.textContent ?? null;
      const style = styles[numAttr(c, "s") ?? 0] ?? PLAIN;
      let cell = null;
      if (t === "s" && v !== null) cell = { text: strings[Number(v)] ?? "", kind: "s", style };
      else if (t === "inlineStr") cell = { text: stringText(kid(c, "is")), kind: "s", style };
      else if (t === "str" && v !== null) cell = { text: v, kind: "s", style };
      else if (t === "b" && v !== null) cell = { text: v === "1" ? "TRUE" : "FALSE", kind: "b", style };
      else if (t === "e" && v !== null) cell = { text: v, kind: "e", style };
      else if (t === "d" && v !== null) cell = { text: v, kind: "s", style };
      else if (v !== null && v !== "" && Number.isFinite(Number(v))) cell = { text: formatNumber(Number(v), style.numFmt, date1904), kind: "n", style };
      // A formula Excel hasn't calculated yet (as in workbooks AMP's agents write): show the formula.
      else if (v === null && kid(c, "f")?.textContent) cell = { text: `=${kid(c, "f").textContent}`, kind: "s", style };
      else if (style.fill) cell = { text: "", kind: "s", style };
      if (!cell) continue;
      const formula = kid(c, "f")?.textContent;
      if (formula) cell.formula = `=${formula}`;
      if (!cells.has(rowIndex)) cells.set(rowIndex, new Map());
      cells.get(rowIndex).set(colIndex, cell);
      rows = Math.max(rows, rowIndex + 1);
      cols = Math.max(cols, colIndex + 1);
    }
  }

  const merges = new Map();
  const covered = new Set();
  for (const m of kids(kid(root, "mergeCells"), "mergeCell")) {
    const [a, b] = (attr(m, "ref") ?? "").split(":").map(parseRef);
    if (!a || !b || a[0] >= MAX_ROWS || a[1] >= MAX_COLS) continue;
    const r2 = Math.min(b[0], MAX_ROWS - 1);
    const c2 = Math.min(b[1], MAX_COLS - 1);
    merges.set(`${a[0]}:${a[1]}`, [r2 - a[0] + 1, c2 - a[1] + 1]);
    for (let r = a[0]; r <= r2; r++) for (let c = a[1]; c <= c2; c++) if (r !== a[0] || c !== a[1]) covered.add(`${r}:${c}`);
    rows = Math.max(rows, r2 + 1);
    cols = Math.max(cols, c2 + 1);
  }

  const widths = new Map();
  for (const col of kids(kid(root, "cols"), "col")) {
    const width = numAttr(col, "width");
    if (width == null) continue;
    const px = boolAttr(col, "hidden") ? 0 : Math.round(width * 7 + 5);
    for (let i = (numAttr(col, "min") ?? 1) - 1; i < Math.min(numAttr(col, "max") ?? 1, MAX_COLS); i++) widths.set(i, px);
  }
  return { name, cells, rows, cols, merges, covered, widths, truncated };
}

function cellCss(cell) {
  const s = cell.style;
  const css = [];
  if (s.bold) css.push("font-weight:600");
  if (s.italic) css.push("font-style:italic");
  if (s.underline) css.push("text-decoration:underline");
  const color = cssColor(s.color);
  if (color && s.color?.toLowerCase() !== "000000") css.push(`color:${color}`);
  const fill = cssColor(s.fill);
  if (fill) css.push(`background:${fill}`);
  const align = s.align && ["left", "center", "right", "justify"].includes(s.align) ? s.align : s.align === "centerContinuous" ? "center" : cell.kind === "n" ? "right" : cell.kind === "b" || cell.kind === "e" ? "center" : null;
  if (align) css.push(`text-align:${align}`);
  if (s.wrap) css.push("white-space:pre-wrap");
  return css.length ? ` style="${css.join(";")}"` : "";
}

function renderSheet(sheet, index) {
  if (sheet.rows === 0) return `<section class="sheet" id="p${index}"><p class="sheet-empty">This sheet is empty.</p></section>`;
  const widths = Array.from({ length: sheet.cols }, (_, c) => sheet.widths.get(c) ?? 72);
  const colgroup = `<colgroup><col style="width:44px">${widths.map((w) => `<col style="width:${w}px">`).join("")}</colgroup>`;
  const head = `<thead><tr><th class="corner"></th>${widths.map((_, c) => `<th>${columnName(c)}</th>`).join("")}</tr></thead>`;
  const body = [];
  for (let r = 0; r < sheet.rows; r++) {
    const row = sheet.cells.get(r);
    let tr = `<tr><th>${r + 1}</th>`;
    for (let c = 0; c < sheet.cols; c++) {
      const key = `${r}:${c}`;
      if (sheet.covered.has(key)) continue;
      const span = sheet.merges.get(key);
      const spanAttrs = span ? `${span[0] > 1 ? ` rowspan="${span[0]}"` : ""}${span[1] > 1 ? ` colspan="${span[1]}"` : ""}` : "";
      const cell = row?.get(c);
      tr += cell ? `<td${spanAttrs}${cell.formula ? ` class="f" title="${esc(cell.formula)}"` : ""}${cellCss(cell)}>${esc(cell.text)}</td>` : `<td${spanAttrs}></td>`;
    }
    body.push(`${tr}</tr>`);
  }
  const total = widths.reduce((a, b) => a + b, 44);
  const note = sheet.truncated ? `<p class="preview-note">Showing the first ${MAX_ROWS.toLocaleString("en-US")} rows and ${MAX_COLS} columns. Download the file to see the rest.</p>` : "";
  return `<section class="sheet" id="p${index}">${note}<table class="grid" style="width:${total}px">${colgroup}${head}<tbody>${body.join("")}</tbody></table></section>`;
}

const CSS = `
body{background:#fff;color:#1d1d1d}
.book>input{position:absolute;opacity:0;pointer-events:none}
.tabs{position:sticky;top:0;z-index:3;display:flex;gap:2px;overflow-x:auto;padding:6px 8px 0;background:#f3f3f3;border-bottom:1px solid #d9d9d9;height:38px}
.tabs label{flex:none;padding:6px 14px;border:1px solid transparent;border-bottom:0;border-radius:6px 6px 0 0;font-size:13px;color:#555;cursor:pointer;white-space:nowrap}
.tabs label:hover{background:#e8e8e8}
.sheet{display:none}
.sheet-empty{padding:32px;color:#8a8f9c;text-align:center}
.grid{border-collapse:separate;border-spacing:0;table-layout:fixed;font-size:13px}
.grid td,.grid th{border-right:1px solid #e6e6e6;border-bottom:1px solid #e6e6e6;padding:2px 6px;height:22px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;vertical-align:bottom}
.grid thead th{position:sticky;top:38px;z-index:2;background:#f7f7f7;color:#777;font-weight:500;text-align:center;font-size:12px}
.grid tbody th{position:sticky;left:0;z-index:1;background:#f7f7f7;color:#777;font-weight:500;text-align:center;font-size:12px}
.grid thead th.corner{left:0;z-index:4}
.sheet{padding-bottom:24px}
`;

/** The visible sheets of a workbook. */
async function readWorkbook(data) {
  const pkg = await openPackage(data);
  const workbook = await readXml(pkg, "xl/workbook.xml");
  if (!workbook) throw new Error("Not a workbook.");
  const rels = await readRels(pkg, "xl/workbook.xml");
  const date1904 = boolAttr(kid(workbook, "workbookPr"), "date1904") ?? false;
  const strings = kids(await readXml(pkg, "xl/sharedStrings.xml"), "si").map(stringText);
  const styles = await readStyles(pkg);

  const sheets = [];
  for (const s of kids(kid(workbook, "sheets"), "sheet")) {
    if (attr(s, "state") === "hidden" || attr(s, "state") === "veryHidden") continue;
    const rel = rels.get(relId(s));
    if (!rel || rel.type !== "worksheet") continue; // chart sheets and dialogs have no grid
    sheets.push(await readSheet(pkg, rel.target, attr(s, "name") ?? `Sheet ${sheets.length + 1}`, strings, styles, date1904));
  }
  return sheets;
}

/**
 * A workbook as text an agent can read: each sheet under its name, one row per line with cells
 * separated by " | ", as formatted in Excel. Formulas Excel hasn't calculated show as formulas.
 */
export async function xlsxToText(data) {
  const sheets = await readWorkbook(data);
  if (sheets.length === 0) return "(This workbook has no sheets.)";
  return sheets
    .map((sheet) => {
      const lines = [`## Sheet: ${sheet.name}`];
      for (let r = 0; r < sheet.rows; r++) {
        const row = sheet.cells.get(r);
        if (!row) continue;
        lines.push(Array.from({ length: sheet.cols }, (_, c) => row.get(c)?.text ?? "").join(" | ").replace(/(\s\|\s)+$/, ""));
      }
      if (sheet.truncated) lines.push(`(Only the first ${MAX_ROWS} rows and ${MAX_COLS} columns are shown.)`);
      return lines.join("\n");
    })
    .join("\n\n");
}

export async function xlsxToHtml(data, title) {
  const sheets = await readWorkbook(data);
  if (sheets.length === 0) return page(title, CSS, `<p class="sheet-empty">This workbook has no sheets to show.</p>`);

  const inputs = sheets.map((_, i) => `<input type="radio" name="sheet" id="s${i}"${i === 0 ? " checked" : ""}>`).join("");
  const tabs = `<nav class="tabs">${sheets.map((s, i) => `<label for="s${i}">${esc(s.name)}</label>`).join("")}</nav>`;
  const switches = sheets
    .map((_, i) => `#s${i}:checked~#p${i}{display:block}#s${i}:checked~.tabs label[for="s${i}"]{background:#fff;border-color:#d9d9d9;color:#111;font-weight:600;margin-bottom:-1px}`)
    .join("");
  return page(title, CSS + switches, `<div class="book">${inputs}${tabs}${sheets.map(renderSheet).join("")}</div>`);
}

// ---------------------------------------------------------------------------
// Reading cell values (for imports)
// ---------------------------------------------------------------------------

/** A cell's value: text, a number, true/false, or null when empty. Date cells come back as "YYYY-MM-DD" (with " HH:mm" when they hold a time). */

const isDateFormat = (code) => tokenize(code).some((t) => t.tok && isDateToken(t.tok) && !t.tok.startsWith("."));

function dateText(serial, date1904) {
  const d = serialToDate(serial, date1904);
  const day = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  return d.getUTCHours() || d.getUTCMinutes() ? `${day} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` : day;
}

/**
 * The cell values of one sheet by name (hidden sheets too, matched ignoring case), as rows where
 * index 0 is sheet row 1; rows with no cells are empty arrays. Null when there is no such sheet.
 * Reads at most `maxRows` rows and `maxCols` columns; `truncated` says more was left unread.
 */
export async function readSheetRows(data, sheetName, opts = {}) {
  const maxRows = opts.maxRows ?? 10_000;
  const maxCols = opts.maxCols ?? MAX_COLS;
  const pkg = await openPackage(data);
  const workbook = await readXml(pkg, "xl/workbook.xml");
  if (!workbook) throw new Error("Not a workbook.");
  const rels = await readRels(pkg, "xl/workbook.xml");
  const date1904 = boolAttr(kid(workbook, "workbookPr"), "date1904") ?? false;
  const entry = kids(kid(workbook, "sheets"), "sheet").find((s) => (attr(s, "name") ?? "").toLowerCase() === sheetName.toLowerCase());
  const rel = entry ? rels.get(relId(entry)) : undefined;
  if (!rel || rel.type !== "worksheet") return null;
  const strings = kids(await readXml(pkg, "xl/sharedStrings.xml"), "si").map(stringText);
  const styles = await readStyles(pkg);
  const root = await readXml(pkg, rel.target);
  const rows = [];
  let truncated = false;
  let rowIndex = -1;
  for (const row of kids(kid(root, "sheetData"), "row")) {
    rowIndex = (numAttr(row, "r") ?? rowIndex + 2) - 1;
    if (rowIndex >= maxRows) {
      truncated = true;
      break;
    }
    let colIndex = -1;
    const out = [];
    for (const c of kids(row, "c")) {
      colIndex = parseRef(attr(c, "r") ?? "")?.[1] ?? colIndex + 1;
      if (colIndex >= maxCols) {
        truncated = true;
        continue;
      }
      const t = attr(c, "t") ?? "n";
      const v = kid(c, "v")?.textContent ?? null;
      let value = null;
      if (t === "s" && v !== null) value = strings[Number(v)] ?? "";
      else if (t === "inlineStr") value = stringText(kid(c, "is"));
      else if ((t === "str" || t === "e" || t === "d") && v !== null) value = v;
      else if (t === "b" && v !== null) value = v === "1";
      else if (v !== null && v !== "" && Number.isFinite(Number(v))) {
        const n = Number(v);
        value = isDateFormat((styles[numAttr(c, "s") ?? 0] ?? PLAIN).numFmt) ? dateText(n, date1904) : Number(n.toPrecision(15));
      }
      out[colIndex] = value;
    }
    while (rows.length < rowIndex) rows.push([]);
    rows[rowIndex] = out;
  }
  return { rows, truncated };
}
