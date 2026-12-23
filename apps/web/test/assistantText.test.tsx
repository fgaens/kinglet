import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AssistantText } from "../src/components/assistant/AssistantText.tsx";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

const render = (text: string) => act(() => root.render(<AssistantText text={text} />));

describe("AssistantText", () => {
  it("shows a rule report with bold text and a list instead of asterisks", () => {
    render('**Newsletters: 1 message archived**\n\n- **Garden Weekly**, "Issue 6": archived');
    expect(container.querySelector("strong")?.textContent).toBe("Newsletters: 1 message archived");
    expect(container.querySelectorAll("li")).toHaveLength(1);
    expect(container.textContent).not.toContain("**");
  });

  it("keeps single line breaks and shows unfinished markdown while a reply streams", () => {
    render("Hi Carol,\nThanks **for");
    expect(container.querySelectorAll("br")).toHaveLength(1);
    expect(container.textContent).toContain("Thanks **for");
  });

  it("loads nothing remote and runs no html from the reply", () => {
    render(
      '![p](https://tracker.example/p.gif)\n\n<img src="x" onerror="alert(1)">\n\n[a](javascript:alert(1))',
    );
    expect(container.querySelector("img, script, [onerror], [style]")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
  });

  it("opens links outside Kinglet and shows their address", () => {
    render("[Your bank](https://example.org/pay)");
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://example.org/pay");
    expect(link?.title).toBe("https://example.org/pay");
    expect(link?.target).toBe("_blank");
    expect(link?.rel).toBe("noopener noreferrer");
  });
});
