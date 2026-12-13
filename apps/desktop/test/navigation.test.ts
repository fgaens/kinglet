import { describe, expect, it } from "vitest";
import { decideNavigation } from "../src/navigation.ts";

const origin = "http://127.0.0.1:4871";

describe("decideNavigation", () => {
  it("keeps the app's own pages, including the OAuth callback, in the window", () => {
    expect(decideNavigation("http://127.0.0.1:4871/inbox/1", origin)).toBe("allow");
    expect(decideNavigation("http://127.0.0.1:4871/oauth/callback?code=abc", origin)).toBe("allow");
  });

  it("opens other web pages and mail links in the default browser", () => {
    expect(decideNavigation("https://accounts.example.com/o/oauth2/auth?x=1", origin)).toBe(
      "external",
    );
    expect(decideNavigation("http://127.0.0.1:4870/", origin)).toBe("external");
    expect(decideNavigation("mailto:jane@example.com", origin)).toBe("external");
  });

  it("blocks other schemes and invalid URLs", () => {
    expect(decideNavigation("file:///etc/passwd", origin)).toBe("block");
    expect(decideNavigation("javascript:alert(1)", origin)).toBe("block");
    expect(decideNavigation("not a url", origin)).toBe("block");
  });
});
