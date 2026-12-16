import { readFileSync } from "node:fs";

const css = (name: string) => readFileSync("src/web/" + name + ".css", "utf8");

// The guest desk has a single light palette. In Inventory the same marks need
// a second ink, tint and border for each layer. The host chooses the scheme.
const dark = new Map<string, string>();
function pair(night: string, day: string) {
  for (const color of day.split(" ")) dark.set("#" + color, "#" + night);
}
pair("19191d", "fff ffffff");
pair("121215", "fcfdfb f9fbf8 f9fbf7 f8faf7 f8faf6 f8fbf6 f7f8f5 f7f9f6");
pair("202025", "f6f8f5 f6faf4 f5f7f4 f5f8f3 f5f8f4 f5f9f3 f4f7f3 f4f8f5 f3f6f0 f3f7f0 f3f7f1 f2f6f0 f1f4ee f0f4ee eff1ed eff3ee edf1ef");
pair("323238", "e6eae3 e1e7df e1e8de d8ded6 d8e0d7 d9e4d6 d3ddd4 d1ded3 cfdbd1 cdd9cf cdd9c9");
pair("505259", "cbd5cb cbd5cc c9d4ca c7d0c6 c4d1c2 bfcbbf bacbbd b8cab8 b6cabc b4cab6 a6b5aa a4b9aa a2b5a6 90a094");
pair("e1e4e2", "1b2b22 24372a 273f31 304c3b 334a38 354e3d 384c3d 385442 385840 42594a 455747 465749");
pair("b4bab7", "3f5e49 46604e 485d4d 486754 4e6359 525d54 526358 526456 526559 536158 58675e 586c5d 5c5a49 637264 688773 6b7c6d 748079 75877a");
pair("15291e", "f3faf2 f3f8f2 f2f7f2 f1f5ef eef4ec ecf6ed edf5ec edf6ed eaf2e6 eaf4e9 e8f1e8 e7f1e6 e6f2e5 e5efe4 e5f1e1 e1eedf dfecde dfefdd");
pair("22442e", "d4e6d3 d4f0d0 d6efc3 d7eccb d8efde deefde ebfed7 e4e7a4");
pair("477555", "c8dbc6 b0c7ae a9bea9 a6cbae 9ab69d 99b39f 89b996 87a88a 7fa78a 7c9d82 7b9e80 709e7d 6f9676 669673");
pair("9bdbb1", "0b301c 0b3220 123817 123923 134027 153e29 155b37 163c23 164b2a 175c39 19472c 196230 1a5d34 1c5132 20613a 214e31 21512d 22512e 22603b 236f40 256943 264630 265a36 274e3d 287049 2f623d 308352 349559 355840 568861 5b815c 708f77 809b80");
pair("172c3f", "e4f1f6 e6f2fa f1f8fb");
pair("4d7690", "a6c3cf a6c9e3");
pair("9cd4fe", "1f536c 255a72 275f85 285972");
pair("123231", "e4f4ef");
pair("3b7069", "abd2c6");
pair("72ded4", "186c68");
pair("30243b", "faf8fb faf6fd f4eef8 f2eafa f1ebf8 eee5f5 e4d6ee");
pair("816894", "ccb7dc c7afd9 ae95c4");
pair("d9b7fc", "533466 58366a 654780 704d81 71528b");
pair("352712", "fffaf0 fff9ee fff8eb fff8e8 fff4e3 fff1d8 fff1d6 ffefca fdf9f1 fde9c5 f8eddb f0eade eddfc9 eedebe e5dbc6");
pair("926931", "f4c575 e1bf89 d3a565 bc8847 b78137");
pair("f4c47e", "633700 6f4d25 734006 734306 774409 784400 78440a 84500c 85500f 855110 88500c 8c5719 936422 956521");
pair("40211e", "fff3ec fceae6");
pair("8d514c", "e6b195 d8aca4");
pair("ffa592", "793611 933b33 99361a");
pair("19191df7", "fffffff7");

function hostColor(literal: string) {
  const color = literal === "white" ? "#fff" : literal;
  const alternate = dark.get(color);
  return alternate ? `light-dark(${color}, ${alternate})` : literal;
}

/**
 * The host owns the document, fonts, color scheme and navigation. Measure the space
 * inside its sidebar, including when the sidebar is collapsed or opened on a tablet.
 */
export function workspaceStyles() {
  const desk = ["style", "knowledge", "lineage"].map(css).join("\n")
    .replace(/@font-face\s*\{[^}]*\}/gu, "")
    .replace(/#[a-f0-9]{3,8}\b|\bwhite\b(?!-)/gu, hostColor)
    .replaceAll(":root", ":scope")
    .replace(/@media\s*(?=\((?:min|max)-width:)/gu, "@container qualification ")
    .replace(/^(\s*)main\s*\{/gmu, "$1#workspace {")
    .replace(/(?<=\d)vw\b/gu, "cqw");
  // Only the exercise participates in this scope. Inventory buttons, dialogs, tables
  // and page headings retain their original rules even after a desk page is unmounted.
  return "@scope (supplier-qualification) {\n" + desk + "\n" + css("workspace") + "\n}\n";
}
