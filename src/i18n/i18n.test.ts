import { describe, expect, it } from "vitest";
import { __ts, __tt, __tx, setActiveDictionary } from "./runtime";
import { likelySameLanguage, looksSensitive, worthTranslating } from "./translate-client";
import { transformSource } from "../../scripts/i18n/transform.mjs";

describe("interface translation runtime", () => {
  it("switches English → Chinese → Spanish → English", () => {
    expect(__ts("Home")).toBe("Home");
    setActiveDictionary("zh", { Home: "主页" });
    expect(__ts("Home")).toBe("主页");
    setActiveDictionary("es", { Home: "Inicio", "{0} members": "{0} miembros" });
    expect(__ts(" Home ")).toBe(" Inicio ");
    expect(__tt`${3} members`).toBe("3 miembros");
    setActiveDictionary("en", null);
    expect(__ts("Home")).toBe("Home");
    expect(__tt`${3} members`).toBe("3 members");
  });

  it("leaves names, numbers and unknown text untouched", () => {
    setActiveDictionary("es", { Home: "Inicio" });
    expect(__tx("Jay Bien-Aime")).toBe("Jay Bien-Aime");
    expect(__tx(42)).toBe(42);
    setActiveDictionary("en", null);
  });

  it("sets right-to-left layout for Arabic", () => {
    setActiveDictionary("ar", { Home: "الرئيسية" });
    expect(document.documentElement.dir).toBe("rtl");
    setActiveDictionary("en", null);
    expect(document.documentElement.dir).toBe("ltr");
  });
});

describe("build-time string wrapping", () => {
  it("wraps visible text and labels but not class names", () => {
    const out = transformSource(
      'export const A = ({ n, label }) => <button className="px-2 font-bold" aria-label="Close chat" title="Theme &amp; Colors">Save changes {label} {`${n} members`}</button>;',
      "/app/src/A.tsx",
    );
    expect(out.code).toContain('__ts("Save changes ")');
    expect(out.code).toContain('aria-label={__ts("Close chat")}');
    expect(out.code).toContain('title={__ts("Theme & Colors")}');
    expect(out.code).toContain("__tx(label)");
    expect(out.code).toContain("__tt`${n} members`");
    expect(out.code).toContain('className="px-2 font-bold"');
    expect([...out.strings]).toEqual(expect.arrayContaining(["Save changes", "Close chat", "{0} members"]));
  });

  it("does not touch content marked as not translatable", () => {
    const out = transformSource('export const A = ({ name }) => <span translate="no">{name} Hello</span>;', "/app/src/A.tsx");
    expect(out.code).not.toContain("__t");
  });
});

describe("content translation rules", () => {
  it("makes no request when the text is already in the viewer's language", () => {
    expect(likelySameLanguage("Are you available tomorrow to repair my kitchen?", "en")).toBe(true);
    expect(likelySameLanguage("Sí, puedo ir mañana por la mañana y es muy fácil para mi.", "es")).toBe(true);
    expect(likelySameLanguage("Are you available tomorrow to repair my kitchen?", "es")).toBe(false);
    expect(likelySameLanguage("你好，明天有空吗？", "zh")).toBe(true);
    expect(likelySameLanguage("你好，明天有空吗？", "en")).toBe(false);
  });

  it("never auto-translates passwords, verification codes or identifiers", () => {
    expect(looksSensitive("483920")).toBe(true);
    expect(looksSensitive("Your verification code is 483920")).toBe(true);
    expect(looksSensitive("my password is hunter2")).toBe(true);
    expect(looksSensitive("Are you available tomorrow?")).toBe(false);
  });

  it("skips text with nothing to translate", () => {
    expect(worthTranslating("https://yajapp.com @maria #YAJ 🔥")).toBe(false);
    expect(worthTranslating("New music tonight")).toBe(true);
  });
});
