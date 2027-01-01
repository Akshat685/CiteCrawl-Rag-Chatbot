import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import Answer from "@/app/answer";
import { readAnswer } from "@/app/api-client";

const page = { title: "Support", url: "https://example.org/help" };

it("formats a page list with one source link instead of raw Markdown and a repeated URL", () => {
  const text = "Two pages explain this.\n\n* **Support page** (`https://example.org/help`): Get help [Source 1].\n* **Policies**: Read the rules.";
  const html = renderToStaticMarkup(<Answer text={text} sources={[page]} />);
  expect(html).toContain("<ul>");
  expect(html).toContain("<strong>Support page</strong>: Get help");
  expect(html).toContain('href="https://example.org/help"');
  expect(html.match(/https:\/\//g)).toHaveLength(1);
  expect(html).not.toContain("**");
});

it("never shifts source numbers when an unsafe entry is filtered", async () => {
  const response = Response.json({answer:"Check [Source 1] and [Source 2].", sources:[{url:"javascript:void(0)"}, page]});
  const {answer, sources} = await readAnswer(response, () => {});
  const html = renderToStaticMarkup(<Answer text={answer} sources={sources} />);
  expect(html).toContain("[Source 1]");
  expect(html).toContain(">Source 2</a>");
  expect(html).not.toContain("javascript:");
});

it("does not execute markup, load images or turn invented links into trusted sources", () => {
  const text = "<b>text</b> [unverified](https://other.example) ![image](https://other.example/i) `[Source 1]`";
  const html = renderToStaticMarkup(<Answer text={text} sources={[page]} />);
  expect(html).not.toMatch(/<(a |img|b>)/);
  expect(html).toContain("<code>[Source 1]</code>");
});

it("links every page in a grouped citation", () => {
  const pages = [page, { title: "Plans", url: "https://example.org/plans" }];
  for (const text of ["Yes [Source 1, Source 2].", "Yes [Sources 1 and 2]."]) {
    const html = renderToStaticMarkup(<Answer text={text} sources={pages} />);
    expect(html).toContain(">Source 1</a>");
    expect(html).toContain(">Source 2</a>");
  }
});
