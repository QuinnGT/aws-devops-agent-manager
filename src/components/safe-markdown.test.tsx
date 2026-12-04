import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { SafeMarkdown } from "./safe-markdown";

const render = (md: string, headingOffset?: number) => renderToStaticMarkup(<SafeMarkdown headingOffset={headingOffset}>{md}</SafeMarkdown>);

describe("SafeMarkdown remote images", () => {
  const url = "https://attacker.example/c.png?d=SECRET";

  it("renders no img and no image preload, so the viewer's browser fetches nothing", () => {
    const html = render(`![chart](${url})`);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<link");
    expect(html).not.toContain("attacker.example");
    expect(html).toContain("chart");
  });

  it("keeps a link that wraps an image, labelled with the alt text", () => {
    const html = render(`[![build status](${url})](https://example.com/build)`);
    expect(html).not.toContain("<img");
    expect(html).toContain('<a href="https://example.com/build">build status</a>');
  });

  it("drops an image with no alt text and keeps the text around it", () => {
    expect(render(`before ![](${url}) after`)).toBe('<div class="prose prose-sm max-w-none dark:prose-invert"><p>before  after</p></div>');
  });

  it("still shifts headings when images are removed, and keeps raw HTML out", () => {
    const html = render(`# Title\n\n![x](${url})\n\n<img src="${url}">`, 2);
    expect(html).toContain("<h3>Title</h3>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("attacker.example");
  });
});
