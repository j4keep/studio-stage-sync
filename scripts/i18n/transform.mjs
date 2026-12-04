// Build-time i18n: wraps user-facing strings in src/ with runtime lookups and
// collects the catalog of English source strings. Used by the Vite plugin and
// by scripts/i18n/generate-locales.mjs. Source files stay plain English.
import ts from "typescript";
import MagicString from "magic-string";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const UI_ATTRS = new Set([
  "placeholder", "title", "alt", "aria-label", "label", "description", "subtitle", "heading",
  "emptyText", "helperText", "confirmLabel", "cancelLabel", "confirmText", "cancelText", "text",
  "tooltip", "message", "hint", "caption", "emptyTitle", "emptyDescription", "actionLabel", "cta",
  "buttonLabel", "submitLabel", "sub", "tagline", "blurb", "eyebrow", "helper", "note",
]);
const CODE_ATTRS = /^(className|class|style|d|viewBox|href|src|to|key|id|name|type|variant|size|side|align|htmlFor|role|rel|target|accept|pattern|inputMode|autoComplete|fill|stroke|transform|points|data-.*)$/;
const SKIP_TAGS = new Set(["style", "script", "code", "pre", "kbd", "samp"]);
const SKIP_CALLEES = new Set([
  "cn", "clsx", "cva", "twMerge", "from", "select", "eq", "neq", "gt", "gte", "lt", "lte", "in", "is", "or", "not",
  "ilike", "like", "contains", "order", "rpc", "channel", "on", "invoke", "getItem", "setItem", "removeItem", "navigate",
  "addEventListener", "removeEventListener", "querySelector", "querySelectorAll", "createElement", "getElementById",
  "includes", "startsWith", "endsWith", "split", "join", "replace", "replaceAll", "match", "test", "indexOf", "fetch",
  "require", "get", "set", "has", "append", "delete", "localeCompare", "toLocaleDateString", "toLocaleString",
  "toLocaleTimeString", "upload", "getPublicUrl", "dispatchEvent", "postMessage", "padStart", "padEnd", "format",
  "getContext", "setAttribute", "getAttribute", "createObjectURL", "open", "lazy",
]);
const SKIP_KEYS = new Set([
  "className", "class", "id", "key", "href", "to", "src", "path", "url", "method", "table", "bucket", "event", "schema",
  "filter", "accept", "model", "fontFamily", "font", "color", "background", "transition", "ease", "mimeType", "type",
  "icon", "route", "slug", "code", "emoji", "flag",
]);
const TOAST_METHODS = new Set(["success", "error", "info", "warning", "message", "loading"]);
const TOAST_KEYS = new Set(["title", "description", "label"]);
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", mdash: "—", ndash: "–", hellip: "…", copy: "©", rarr: "→", larr: "←", middot: "·", bull: "•", times: "×", rsquo: "’", lsquo: "‘", ldquo: "“", rdquo: "”", trade: "™", reg: "®" };

const letters = (s) => (s.match(/\p{L}/gu) || []).length;

/** Loose check for strings in positions that are always shown to people. */
export function isUi(s) {
  const t = s.trim();
  if (t.length < 2 || t.length > 600 || letters(t) < 2) return false;
  return !/^(https?:|data:|blob:|mailto:|tel:)/.test(t);
}

/** Strict check for free-standing string literals that may or may not be UI text. */
export function isText(s) {
  const t = s.trim();
  if (!isUi(t) || t.length > 400) return false;
  if (/^(\/|\.\/|\.\.\/|@\/|#|\d)/.test(t)) return false;
  if (/[{}<>\\]|=>|\$\{|\(--|rgba?\(|hsla?\(/.test(t)) return false;
  if (/^[MdyHhmsaEPpoOxX,:\s\-/.']+$/.test(t)) return false;
  if (!/\s/.test(t)) {
    if (/^[a-z]/.test(t)) return false;
    if (/[_./:@=]|\d{3,}/.test(t)) return false;
    if (/^[A-Z][a-z0-9]+([A-Z][a-z0-9]+)+$/.test(t)) return false;
    if (/^[A-Z0-9]+$/.test(t) && t.length > 12) return false;
    return true;
  }
  if (!/[A-Z\u0080-\uffff]/.test(t)) {
    if (t.split(/\s+/).some((w) => /[-:\[\]/_=%#]|\d/.test(w.replace(/[.!?,…]+$/, "")))) return false;
  }
  if (/^[a-z_]+(,\s*[a-z_*()]+)+$/.test(t)) return false;
  return true;
}

function decodeEntities(s) {
  let ok = true;
  const out = s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === "#") {
      const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return String.fromCodePoint(n);
    }
    if (ENTITIES[e]) return ENTITIES[e];
    ok = false;
    return m;
  });
  return ok ? out : null;
}

function cleanJsxText(raw) {
  const lines = raw.split(/\r\n|\n|\r/);
  let last = 0;
  for (let i = 0; i < lines.length; i++) if (/[^ \t]/.test(lines[i])) last = i;
  let str = "";
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].replace(/\t/g, " ");
    if (i !== 0) line = line.replace(/^[ ]+/, "");
    if (i !== lines.length - 1) line = line.replace(/[ ]+$/, "");
    if (line) {
      if (i !== last) line += " ";
      str += line;
    }
  }
  return str;
}

const calleeName = (expr) =>
  ts.isIdentifier(expr) ? expr.text : ts.isPropertyAccessExpression(expr) ? expr.name.text : "";

function isToastCall(node) {
  const c = node.expression;
  if (ts.isIdentifier(c)) return ["toast", "alert", "confirm", "prompt"].includes(c.text);
  if (ts.isPropertyAccessExpression(c) && ts.isIdentifier(c.expression)) {
    if (c.expression.text === "toast") return TOAST_METHODS.has(c.name.text);
    if (c.expression.text === "window") return ["alert", "confirm", "prompt"].includes(c.name.text);
  }
  return false;
}

/**
 * @returns {{ code: string, map: any, strings: Set<string> } | null}
 */
export function transformSource(code, id, { sourcemap = true } = {}) {
  const tsx = id.endsWith(".tsx");
  const sf = ts.createSourceFile(id, code, ts.ScriptTarget.Latest, true, tsx ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const ms = new MagicString(code);
  const strings = new Set();
  const handled = new Set();
  let used = false;
  const add = (s) => { const t = s.trim(); if (t) strings.add(t); };

  const wrap = (node, fn) => {
    ms.appendRight(node.getStart(sf), fn + "(");
    ms.appendLeft(node.getEnd(), ")");
    used = true;
  };

  function wrapLeaves(expr, dynamic) {
    if (!expr) return;
    if (ts.isParenthesizedExpression(expr)) return wrapLeaves(expr.expression, dynamic);
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      handled.add(expr);
      if (isUi(expr.text)) { add(expr.text); wrap(expr, "__ts"); }
      return;
    }
    if (ts.isTemplateExpression(expr)) {
      let pattern = expr.head.text;
      expr.templateSpans.forEach((span, i) => { pattern += `{${i}}` + span.literal.text; });
      if (isUi(pattern.replace(/\{\d+\}/g, " "))) {
        add(pattern);
        ms.appendRight(expr.getStart(sf), "__tt");
        used = true;
      }
      return;
    }
    if (ts.isConditionalExpression(expr)) { wrapLeaves(expr.whenTrue, dynamic); wrapLeaves(expr.whenFalse, dynamic); return; }
    if (ts.isBinaryExpression(expr)) {
      const op = expr.operatorToken.kind;
      if (op === ts.SyntaxKind.AmpersandAmpersandToken) return wrapLeaves(expr.right, dynamic);
      if (op === ts.SyntaxKind.BarBarToken || op === ts.SyntaxKind.QuestionQuestionToken) {
        wrapLeaves(expr.left, dynamic); wrapLeaves(expr.right, dynamic);
      }
      return;
    }
    if (dynamic && (ts.isIdentifier(expr) || ts.isPropertyAccessExpression(expr) || ts.isElementAccessExpression(expr) || ts.isCallExpression(expr))) {
      if (ts.isIdentifier(expr) && expr.text === "undefined") return;
      wrap(expr, "__tx");
    }
  }

  function skippedJsx(node) {
    for (let p = node.parent; p; p = p.parent) {
      const open = ts.isJsxElement(p) ? p.openingElement : null;
      if (!open) continue;
      if (SKIP_TAGS.has(open.tagName.getText(sf))) return true;
      for (const a of open.attributes.properties) {
        if (!ts.isJsxAttribute(a)) continue;
        const n = a.name.getText(sf);
        if (n === "data-no-translate") return true;
        if (n === "translate" && a.initializer && ts.isStringLiteral(a.initializer) && a.initializer.text === "no") return true;
      }
    }
    return false;
  }

  function collectLiteral(node) {
    if (handled.has(node)) return;
    const p = node.parent;
    if (!p) return;
    if (ts.isImportDeclaration(p) || ts.isExportDeclaration(p) || ts.isExternalModuleReference(p) || ts.isLiteralTypeNode(p)) return;
    if (ts.isJsxAttribute(p)) return;
    if ((ts.isPropertyAssignment(p) || ts.isPropertySignature(p) || ts.isEnumMember(p)) && p.name === node) return;
    if (ts.isPropertyAssignment(p) && SKIP_KEYS.has(p.name.getText(sf).replace(/['"]/g, ""))) return;
    if (ts.isElementAccessExpression(p) || ts.isCaseClause(p)) return;
    if (ts.isBinaryExpression(p)) {
      const k = p.operatorToken.kind;
      if ([ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken, ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken].includes(k)) return;
    }
    if (ts.isCallExpression(p) || ts.isNewExpression(p)) {
      if (p.expression.kind === ts.SyntaxKind.ImportKeyword) return;
      const full = p.expression.getText(sf);
      if (full.startsWith("console.") || SKIP_CALLEES.has(calleeName(p.expression))) return;
    }
    for (let a = p; a; a = a.parent) {
      if (ts.isTypeNode(a)) return;
      if (ts.isJsxAttribute(a)) { if (CODE_ATTRS.test(a.name.getText(sf))) return; break; }
    }
    if (isText(node.text)) add(node.text);
  }

  function visit(node) {
    if (ts.isJsxText(node)) {
      if (!node.containsOnlyTriviaWhiteSpaces && !skippedJsx(node)) {
        const decoded = decodeEntities(node.text);
        const cleaned = decoded == null ? "" : cleanJsxText(decoded);
        if (cleaned && isUi(cleaned)) {
          add(cleaned);
          const newlines = (node.text.match(/\n/g) || []).length;
          ms.overwrite(node.pos, node.end, `{__ts(${JSON.stringify(cleaned)})}` + "\n".repeat(newlines));
          used = true;
        }
      }
      return;
    }
    if (ts.isJsxExpression(node) && node.expression && !node.dotDotDotToken) {
      const p = node.parent;
      if ((ts.isJsxElement(p) || ts.isJsxFragment(p)) && !skippedJsx(node)) wrapLeaves(node.expression, true);
      else if (ts.isJsxAttribute(p) && UI_ATTRS.has(p.name.getText(sf)) && !skippedJsx(node)) wrapLeaves(node.expression, true);
    } else if (ts.isJsxAttribute(node) && node.initializer && ts.isStringLiteral(node.initializer)) {
      const text = decodeEntities(node.initializer.text);
      if (text != null && UI_ATTRS.has(node.name.getText(sf)) && isUi(text) && !skippedJsx(node)) {
        add(text);
        ms.overwrite(node.initializer.getStart(sf), node.initializer.getEnd(), `{__ts(${JSON.stringify(text)})}`);
        used = true;
      }
      return;
    } else if (ts.isCallExpression(node) && isToastCall(node)) {
      for (const arg of node.arguments.slice(0, 2)) {
        if (ts.isObjectLiteralExpression(arg)) {
          for (const prop of arg.properties) {
            if (ts.isPropertyAssignment(prop) && TOAST_KEYS.has(prop.name.getText(sf))) wrapLeaves(prop.initializer, true);
          }
        } else wrapLeaves(arg, true);
      }
    } else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      collectLiteral(node);
      return;
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);

  if (!used) return { code, map: null, strings };
  ms.prepend('import { __ts, __tx, __tt } from "@/i18n/runtime";');
  return { code: ms.toString(), map: sourcemap ? ms.generateMap({ hires: true, source: id }) : null, strings };
}

export function shouldTransform(id) {
  const f = id.split("?")[0].replace(/\\/g, "/");
  if (f.includes("/node_modules/") || !/\/src\/.*\.tsx?$/.test(f)) return false;
  if (/\.d\.ts$|\.(test|spec)\.tsx?$/.test(f)) return false;
  return !/\/src\/(i18n|integrations|generated|test)\//.test(f);
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** Every English source string the app can show, sorted, with a short version hash. */
export function buildCatalog(root) {
  const all = new Set();
  for (const file of walk(path.join(root, "src"))) {
    if (!shouldTransform(file)) continue;
    try {
      const res = transformSource(fs.readFileSync(file, "utf8"), file, { sourcemap: false });
      for (const s of res.strings) all.add(s);
    } catch (e) {
      console.warn("[i18n] skipped", file, e.message);
    }
  }
  const list = [...all].sort();
  const version = crypto.createHash("sha1").update(list.join("\n")).digest("hex").slice(0, 10);
  return { version, strings: list };
}
