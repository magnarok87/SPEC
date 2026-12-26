/**
 * Readable names for morph keys: "MOUTH_DuckFace" → group "Mouth", name "Duck face".
 */
export type MorphLabel = { key: string; group: string; name: string };

const cache = new Map<string, MorphLabel>();

function sentenceCase(text: string): string {
  const lower = text.toLowerCase();
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

export function morphLabel(key: string): MorphLabel {
  let label = cache.get(key);
  if (!label) {
    const cut = key.indexOf("_");
    const words = (cut > 0 ? key.slice(cut + 1) : key)
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .replace(/_+/g, " ")
      .trim();
    // A trailing single L/R is the side of the face
    const name = sentenceCase(words)
      .replace(/ l$/, " left")
      .replace(/ r$/, " right");
    label = { key, group: cut > 0 ? sentenceCase(key.slice(0, cut)) : "Other", name };
    cache.set(key, label);
  }
  return label;
}

/** "Mouth duck face" */
export function morphFullName(key: string): string {
  const { group, name } = morphLabel(key);
  return group === "Other" ? name : `${group} ${name.toLowerCase()}`;
}

export function groupMorphs(keys: string[]): { group: string; morphs: MorphLabel[] }[] {
  const groups = new Map<string, MorphLabel[]>();
  for (const key of keys) {
    const label = morphLabel(key);
    const list = groups.get(label.group);
    if (list) list.push(label);
    else groups.set(label.group, [label]);
  }
  return Array.from(groups, ([group, morphs]) => ({ group, morphs }));
}
