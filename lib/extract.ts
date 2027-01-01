import { Parser } from "htmlparser2";

export type ExtractedPage = {
  title: string;
  text: string;
  links: string[];
};

// Limits for untrusted HTML. Parsing slows down sharply with very deep nesting,
// so reading stops there and keeps the text found so far.
const MAX_DEPTH = 500;
const MAX_TEXT_CHARS = 200_000;
const MAX_TITLE_CHARS = 300;
const MAX_LINKS = 2_000;
const PARSE_CHUNK_CHARS = 16_384;
// Some sites keep useful text outside <main>, so it must hold most of the page to be used alone.
const MIN_MAIN_SHARE = 0.5;

const HIDDEN_TAGS = new Set([
  "script", "style", "noscript", "svg", "iframe", "canvas", "template",
  "nav", "footer", "aside", "input", "select", "textarea"
]);
const HIDDEN_ROLES = new Set(["navigation", "banner", "contentinfo"]);

// Inline tags do not separate words: "<b>$19</b>/month" stays "$19/month".
const INLINE_TAGS = new Set([
  "a", "abbr", "b", "bdi", "bdo", "cite", "code", "data", "del", "em", "font", "i", "ins", "kbd", "label",
  "mark", "q", "s", "small", "span", "strong", "sub", "sup", "time", "u", "var", "wbr"
]);

// Matches whole words of an id, class or label, so "ad-slot" matches but "thread-body" does not.
const NOISE =
  /(^|[\s_-])(cookies?|consent|gdpr|newsletter|subscribe|popups?|modals?|advert\w*|ads?|promos?|social-share)(?=$|[\s_-])/i;

function isHidden(tag: string, attributes: Record<string, string>): boolean {
  // A class on the page itself, such as "modal-open", says nothing about its content.
  if (tag === "html" || tag === "body" || tag === "main") return false;
  if (HIDDEN_TAGS.has(tag) || HIDDEN_ROLES.has(attributes.role) || attributes["aria-hidden"] === "true") return true;

  const marker = [attributes.id, attributes.class, attributes["aria-label"]].filter(Boolean).join(" ");
  return NOISE.test(marker.replace(/([a-z])([A-Z])/g, "$1-$2"));
}

/** Collects text up to a limit. */
class TextBuffer {
  private parts: string[] = [];
  private length = 0;

  constructor(private readonly limit: number) {}

  add(value: string): void {
    if (this.length >= this.limit) return;
    const part = value.slice(0, this.limit - this.length);
    this.parts.push(part);
    this.length += part.length;
  }

  toString(): string {
    return this.parts.join("").replace(/\s+/g, " ").trim();
  }
}

type OpenElement = { hidden: boolean; isMain: boolean };

/** Read a page in one pass, adding each piece of text at most once. */
export function extractPage(html: string): ExtractedPage {
  const links: string[] = [];
  const title = new TextBuffer(MAX_TITLE_CHARS);
  const heading = new TextBuffer(MAX_TITLE_CHARS);
  const page = new TextBuffer(MAX_TEXT_CHARS);
  const main = new TextBuffer(MAX_TEXT_CHARS);

  const open: OpenElement[] = [];
  let hiddenInPage = 0;
  // Counted separately so a wrapper with an unlucky class cannot hide the main content.
  let hiddenInMain = 0;
  let inMain = false;
  let titleState: "before" | "inside" | "done" = "before";
  let headingState: "before" | "inside" | "done" = "before";

  const addText = (value: string) => {
    if (hiddenInPage === 0) page.add(value);
    if (inMain && hiddenInMain === 0) main.add(value);
  };

  const parser = new Parser({
    onopentag(tag, attributes) {
      const isMain = !inMain && (tag === "main" || attributes.role === "main");
      const hidden = !isMain && isHidden(tag, attributes);
      open.push({ hidden, isMain });
      if (isMain) inMain = true;
      if (hidden) {
        hiddenInPage += 1;
        if (inMain) hiddenInMain += 1;
      }

      if (tag === "title" && titleState === "before" && hiddenInPage === 0) titleState = "inside";
      if (tag === "h1" && headingState === "before") headingState = "inside";

      // Links in menus and footers still lead to other pages.
      const href = tag === "a" ? attributes.href?.trim() : undefined;
      if (href && links.length < MAX_LINKS) links.push(href);

      if (!INLINE_TAGS.has(tag)) addText(" ");
    },
    ontext(value) {
      if (titleState === "inside") {
        title.add(value);
        return;
      }
      if (headingState === "inside") heading.add(value);
      addText(value);
    },
    onclosetag(tag) {
      const element = open.pop();
      if (!element) return;
      if (element.hidden) {
        hiddenInPage -= 1;
        if (inMain) hiddenInMain -= 1;
      }
      if (element.isMain) inMain = false;
      if (tag === "title" && titleState === "inside") titleState = "done";
      if (tag === "h1" && headingState === "inside") headingState = "done";
      if (!INLINE_TAGS.has(tag)) addText(" ");
    }
  });

  for (let start = 0; start < html.length && open.length <= MAX_DEPTH; start += PARSE_CHUNK_CHARS) {
    parser.write(html.slice(start, start + PARSE_CHUNK_CHARS));
  }
  if (open.length <= MAX_DEPTH) parser.end();

  const mainText = main.toString();
  const pageText = page.toString();
  return {
    title: title.toString() || heading.toString() || "Untitled page",
    text: mainText.length > pageText.length * MIN_MAIN_SHARE ? mainText : pageText,
    links
  };
}
