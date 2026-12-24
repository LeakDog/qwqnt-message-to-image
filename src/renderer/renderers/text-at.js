// 内置渲染器：text / at
import { makeNode, registerElementRenderer, atDisplayText, textSegments } from "../ir.js";

// 按最大宽度截断文本，超长尾部加省略号
export function truncateText(ctx, text, maxWidth) {
  const value = String(text || "");
  if (ctx.measureText(value).width <= maxWidth) return value;
  if (ctx.measureText("…").width > maxWidth) return "";
  let end = 0;
  for (const { index, segment } of textSegments(value)) {
    const next = index + segment.length;
    if (ctx.measureText(value.slice(0, next) + "…").width > maxWidth) break;
    end = next;
  }
  return value.slice(0, end) + "…";
}

registerElementRenderer("text", {
  parse(el) {
    if (!el?.textElement) return null;
    const text = el.textElement;
    if (text.atType && text.atType !== "0") {
      return makeNode("at", true, { text: atDisplayText(text) });
    }
    return makeNode("text", true, { text: text.content });
  },
  measure(ctx, node) {
    const w = ctx.measureText(node.data.text || "").width;
    return { w, h: 20 };
  },
});

registerElementRenderer("at", {
  parse(el) {
    if (!el?.atElement) return null;
    const text = atDisplayText(el.atElement);
    if (!text) return null;
    return makeNode("at", true, { text });
  },
  measure(ctx, node) {
    const w = ctx.measureText(node.data.text || "").width;
    return { w, h: 20 };
  },
});
