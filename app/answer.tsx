import Markdown from "react-markdown";
import type { Nodes, PhrasingContent, Root } from "mdast";
import type { Source } from "@/lib/types";
import { webUrl } from "./api-client";

function citation(number: number, source: Source): PhrasingContent {
  return {
    type: "link", url: source.url,
    children: [{ type: "text", value: "Source " + number }]
  };
}

// "[Source 1, Source 2]" or "[Sources 1 and 2]", which models write despite the prompt.
const groupedCitations = /\[sources?\s+\d+(?:(?:\s*[,;&]\s*|\s+and\s+|,\s*and\s+)(?:sources?\s+)?\d+)+\]/gi;

// Transform prose only. Code blocks, link destinations and literal HTML stay inert.
function citePages(sources: Source[]) {
  const pages = new Map(sources.map((source, i) => [source.number ?? i + 1, source]));
  const numbers = new Map(sources.map((source, i) => [source.url, source.number ?? i + 1]));

  function format(parts: PhrasingContent[]) {
    const result: PhrasingContent[] = [];
    for (const [i, part] of parts.entries()) {
      if (part.type === "inlineCode") {
        const number = numbers.get(part.value);
        const source = number && pages.get(number);
        const before = result.at(-1);
        const after = parts[i + 1];
        // Older answers often include both a parenthesized URL and its citation.
        if (number && before?.type === "text" && before.value.endsWith("(") &&
            after?.type === "text" && after.value.startsWith(")") &&
            after.value.includes("[Source " + number + "]")) {
          before.value = before.value.slice(0, -1).trimEnd();
          after.value = after.value.slice(1);
        } else {
          result.push(number && source ? citation(number, source) : part);
        }
      } else if (part.type === "text") {
        const text = part.value.replace(groupedCitations, group =>
          (group.match(/\d+/g) ?? []).map(number => "[Source " + number + "]").join(" "));
        let start = 0;
        const references = /\[Source\s+(\d+)\]|https?:\/\/[^\s<>()\[\]]+[^\s<>()\[\].,;:!?]/gi;
        for (const match of text.matchAll(references)) {
          const number = match[1] ? Number(match[1]) : numbers.get(match[0]);
          const source = number && pages.get(number);
          if (!number || !source) continue;
          if (match.index > start) result.push({ type: "text", value: text.slice(start, match.index) });
          result.push(citation(number, source));
          start = match.index + match[0].length;
        }
        if (start < text.length) result.push({ type: "text", value: text.slice(start) });
      } else {
        result.push(part);
      }
    }
    return result;
  }

  function visit(node: Nodes) {
    if (node.type === "paragraph" || node.type === "heading") {
      node.children = format(node.children);
    } else if ("children" in node) {
      node.children.forEach(visit);
    }
  }
  return () => (root: Root) => visit(root);
}

export default function Answer({ text, sources }: { text: string; sources: Source[] }) {
  return (
    <Markdown
      remarkPlugins={[citePages(sources)]}
      components={{
        h1: ({ children }) => <h3>{children}</h3>,
        h2: ({ children }) => <h3>{children}</h3>,
        h4: ({ children }) => <h3>{children}</h3>,
        h5: ({ children }) => <h3>{children}</h3>,
        h6: ({ children }) => <h3>{children}</h3>,
        img: ({ alt }) => <>{alt}</>,
        a: ({ href, children }) => {
          const source = sources.find(item => item.url === href);
          if (!source || !href || !webUrl(href)) return <>{children}</>;
          return (
            <a href={href} target="_blank" rel="noopener noreferrer" title={source.title || href}>
              {children}
            </a>
          );
        }
      }}
    >
      {text}
    </Markdown>
  );
}
