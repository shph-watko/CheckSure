import type { JSONContent } from "@tiptap/core";

const allowedNodes = new Set([
  "doc", "paragraph", "heading", "blockquote", "bulletList", "orderedList",
  "listItem", "horizontalRule", "hardBreak", "codeBlock", "image",
  "table", "tableRow", "tableHeader", "tableCell", "text",
]);
const allowedMarks = new Set(["bold", "italic", "strike", "underline", "link", "textStyle", "highlight"]);
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const colour = /^#[0-9a-f]{6}$/i;
const fontSizes = new Set(["12px","14px","16px","18px","20px","22px","24px","28px","32px","36px","40px","48px"]);
const fontFamilies = new Set(["TH Sarabun PSK","Arial","Tahoma","Georgia","Verdana","Times New Roman"]);
const MAX_NODES = 5000;
const MAX_TEXT = 20000;

export interface CleanRichDocument {
  document: JSONContent;
  mediaIds: string[];
  textLength: number;
}

export function validateRichDocument(input: unknown): CleanRichDocument | null {
  if (!input || typeof input !== "object" || Array.isArray(input)) return null;
  let nodeCount = 0;
  let textLength = 0;
  const mediaIds = new Set<string>();

  const clean = (node: unknown, depth = 0): JSONContent | null => {
    if (!node || typeof node !== "object" || Array.isArray(node) || depth > 18) return null;
    const value = node as Record<string, unknown>;
    if (typeof value.type !== "string" || !allowedNodes.has(value.type)) return null;
    nodeCount += 1;
    if (nodeCount > MAX_NODES) return null;

    if (value.type === "text") {
      if (typeof value.text !== "string" || value.text.length > MAX_TEXT) return null;
      textLength += value.text.length;
      if (textLength > MAX_TEXT) return null;
    }

    const result: JSONContent = { type: value.type };
    if (value.type === "heading") {
      const attrs = value.attrs && typeof value.attrs === "object" ? value.attrs as Record<string, unknown> : {};
      const level = Number(attrs.level ?? 1);
      if (![1, 2, 3].includes(level)) return null;
      const textAlign = attrs.textAlign;
      result.attrs = {
        level,
        ...(textAlign === "left" || textAlign === "center" || textAlign === "right" || textAlign === "justify" ? { textAlign } : {}),
      };
    } else if (value.type === "paragraph") {
      const attrs = value.attrs && typeof value.attrs === "object" ? value.attrs as Record<string, unknown> : {};
      const textAlign = attrs.textAlign;
      if (textAlign === "left" || textAlign === "center" || textAlign === "right" || textAlign === "justify") result.attrs = { textAlign };
    } else if (value.type === "orderedList") {
      const attrs = value.attrs && typeof value.attrs === "object" ? value.attrs as Record<string, unknown> : {};
      const start = Number(attrs.start ?? 1);
      if (!Number.isInteger(start) || start < 1 || start > 1000) return null;
      result.attrs = { start };
    } else if (value.type === "image") {
      const attrs = value.attrs && typeof value.attrs === "object" ? value.attrs as Record<string, unknown> : {};
      if (typeof attrs.src !== "string") return null;
      const match = attrs.src.match(/^\/api\/content\/media\/([0-9a-f-]{36})$/i);
      if (!match || !uuid.test(match[1])) return null;
      mediaIds.add(match[1]);
      result.attrs = {
        src: attrs.src,
        alt: typeof attrs.alt === "string" ? attrs.alt.slice(0, 250) : "",
        title: typeof attrs.title === "string" ? attrs.title.slice(0, 250) : null,
      };
    } else if (["paragraph", "tableCell", "tableHeader"].includes(value.type)) {
      const attrs = value.attrs && typeof value.attrs === "object" ? value.attrs as Record<string, unknown> : {};
      const align = attrs.textAlign;
      if (align === "left" || align === "center" || align === "right" || align === "justify") {
        result.attrs = { textAlign: align };
      }
      if (value.type === "tableCell" || value.type === "tableHeader") {
        const colspan = Number(attrs.colspan ?? 1);
        const rowspan = Number(attrs.rowspan ?? 1);
        if (!Number.isInteger(colspan) || colspan < 1 || colspan > 10 || !Number.isInteger(rowspan) || rowspan < 1 || rowspan > 10) return null;
        result.attrs = { ...(result.attrs ?? {}), colspan, rowspan };
      }
    } else if (value.type === "text") {
      result.text = value.text as string;
    }

    if (Array.isArray(value.marks)) {
      const marks = [];
      for (const candidate of value.marks.slice(0, 8)) {
        if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) continue;
        const mark = candidate as Record<string, unknown>;
        if (typeof mark.type !== "string" || !allowedMarks.has(mark.type)) continue;
        if (mark.type === "link") {
          const attrs = mark.attrs && typeof mark.attrs === "object" ? mark.attrs as Record<string, unknown> : {};
          const href = typeof attrs.href === "string" ? attrs.href.trim() : "";
          const safe = /^https:\/\//i.test(href) || /^mailto:[^\s]+$/i.test(href) || /^\/api\/content\/media\/[0-9a-f-]{36}$/i.test(href);
          if (!safe) continue;
          const mediaMatch = href.match(/^\/api\/content\/media\/([0-9a-f-]{36})$/i);
          if (mediaMatch && uuid.test(mediaMatch[1])) mediaIds.add(mediaMatch[1]);
          marks.push({ type: "link", attrs: { href, target: "_blank", rel: "noopener noreferrer" } });
        } else if (mark.type === "textStyle" || mark.type === "highlight") {
          const attrs = mark.attrs && typeof mark.attrs === "object" ? mark.attrs as Record<string, unknown> : {};
          const safeAttrs: Record<string, string> = {};
          if (typeof attrs.color === "string" && colour.test(attrs.color)) safeAttrs.color = attrs.color;
          if (mark.type === "textStyle") {
            if (typeof attrs.fontSize === "string" && fontSizes.has(attrs.fontSize)) safeAttrs.fontSize = attrs.fontSize;
            if (typeof attrs.fontFamily === "string" && fontFamilies.has(attrs.fontFamily)) safeAttrs.fontFamily = attrs.fontFamily;
          }
          if (Object.keys(safeAttrs).length) marks.push({ type: mark.type, attrs: safeAttrs });
          else marks.push({ type: mark.type });
        } else {
          marks.push({ type: mark.type });
        }
      }
      if (marks.length) result.marks = marks;
    }

    if (Array.isArray(value.content)) {
      const children: JSONContent[] = [];
      for (const child of value.content) {
        const cleanedChild = clean(child, depth + 1);
        if (!cleanedChild) return null;
        children.push(cleanedChild);
      }
      result.content = children;
    } else if (value.type === "doc" || value.type === "paragraph" || value.type === "heading" || value.type === "listItem" || value.type === "blockquote" || value.type === "bulletList" || value.type === "orderedList" || value.type === "table" || value.type === "tableRow" || value.type === "tableCell" || value.type === "tableHeader") {
      result.content = [];
    }

    return result;
  };

  const document = clean(input);
  if (!document || document.type !== "doc" || textLength === 0) return null;
  return { document, mediaIds: [...mediaIds], textLength };
}
