import { describe, expect, it } from "vitest";
import { extractPage } from "../lib/extract";

const filler = `<p>${"Useful words about this product for readers. ".repeat(20)}</p>`;
const textOf = (html: string) => extractPage(html).text;

describe("extractPage content", () => {
  it.each([
    ["a price in a table", "<table><tr><td>Starter</td><td>$19/month</td></tr></table>", "Starter $19/month"],
    ["a short list item", "<ul><li>Email support</li></ul>", "Email support"],
    ["a code block", "<pre><code>npm install lantern</code></pre>", "npm install lantern"],
    ["a definition", "<dl><dt>Warranty</dt><dd>Two years</dd></dl>", "Warranty Two years"],
    ["text in a plain div", "<div>5 Main Street, Pune</div>", "5 Main Street, Pune"],
    ["a question inside a button", "<h3><button>Do you ship abroad?</button></h3>", "Do you ship abroad?"],
    ["text split by inline tags", "<p><b>$19</b>/month &amp; up</p>", "$19/month & up"]
  ])("keeps %s", (_name, html, expected) => {
    expect(textOf(`<main>${filler}${html}</main>`)).toContain(expected);
    expect(textOf(`<body>${filler}${html}</body>`)).toContain(expected);
  });

  it("leaves out surrounding text when <main> holds most of the page", () => {
    expect(textOf(`<div>Language list</div><main>${filler}</main>`)).not.toContain("Language list");
  });

  it("adds nested text only once", () => {
    const text = textOf(`<main>${filler}<ul><li><p>Appears once.</p></li></ul></main>`);
    expect(text.split("Appears once.")).toHaveLength(2);
  });

  it.each(["download-section", "thread-body", "lead-text", "head-content", "roadmap", "gradients"])(
    "keeps content with the class %s", name => {
      expect(textOf(`<body><div class="${name}">${filler}</div></body>`)).toContain("Useful words");
    }
  );

  it.each([
    `<body class="modal-open">${filler}</body>`,
    `<body><div class="modal"><main>${filler}</main></div></body>`,
    `<body><form id="aspnetForm">${filler}</form></body>`,
    `<body>${filler}<main>Short</main></body>`,
    `<body><header>${filler}</header><main><p>${"Latest news from the team. ".repeat(12)}</p></main></body>`
  ])("does not lose the page content in %#", html => expect(textOf(html)).toContain("Useful words"));

  it.each([
    '<div class="cookie-banner">NOISE</div>', '<div id="cookieBanner">NOISE</div>', '<div class="ad-slot">NOISE</div>',
    '<div class="advertisement">NOISE</div>', '<div aria-label="Cookie consent">NOISE</div>', '<div role="navigation">NOISE</div>',
    "<nav>NOISE</nav>", "<footer>NOISE</footer>", "<script>NOISE</script>", "<style>NOISE</style>",
    '<div aria-hidden="true">NOISE</div>', "<svg><title>NOISE</title></svg>"
  ])("removes %s", html => {
    expect(textOf(`<body>${filler}${html}</body>`)).not.toContain("NOISE");
    expect(textOf(`<main>${filler}${html}</main>`)).not.toContain("NOISE");
  });
});

describe("extractPage title and links", () => {
  it("uses the title, then the first heading, then a default", () => {
    expect(extractPage("<svg><title>Icon</title></svg><title> My  page </title><h1>Heading</h1>").title).toBe("My page");
    expect(extractPage("<h1>First <em>heading</em></h1><h1>Second</h1>").title).toBe("First heading");
    expect(extractPage("<p>Text</p>").title).toBe("Untitled page");
  });

  it("finds links in menus and footers", () => {
    const html = '<nav><a href="/a">A</a></nav><footer><a href=" /b ">B</a></footer><a>none</a>';
    expect(extractPage(html).links).toEqual(["/a", "/b"]);
  });
});

describe("extractPage with hostile pages", () => {
  const size = 2_000_000;
  const fill = (piece: string) => piece.repeat(Math.ceil(size / piece.length));

  it.each([
    ["nested lists", fill("<ul><li>some list text that is long enough ")],
    ["nested divs", fill("<div>")],
    ["unmatched closing tags", "<div>".repeat(400) + fill("</p>")],
    ["many siblings", fill("<p>a</p>")],
    ["many links", fill("<a href=/x>x</a>")],
    ["an unclosed tag", "<div " + fill("a=b ")],
    ["a long class", `<div class="${fill("ad ad_")}">`],
    ["plain text", fill("word ")]
  ])("handles 2 MB of %s quickly", (_name, html) => {
    const started = performance.now();
    const page = extractPage(html);
    expect(performance.now() - started).toBeLessThan(3000);
    expect(page.text.length).toBeLessThanOrEqual(200_000);
    expect(page.links.length).toBeLessThanOrEqual(2_000);
  });

  it("keeps the text found before very deep nesting", () => {
    expect(textOf(`<body>${filler}${"<div>".repeat(50_000)}`)).toContain("Useful words");
  });
});
