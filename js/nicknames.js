export function nameKey(value) {
  return value.trim().replace(/\s+/gu, " ").normalize("NFC").toLocaleLowerCase("ru");
}

export function nicknames(value) {
  const unique = new Map();
  for (const part of value.split(/[,;]+/)) {
    const name = part.trim().replace(/\s+/gu, " ").normalize("NFC");
    if (name && !unique.has(nameKey(name))) unique.set(nameKey(name), name);
  }
  return [...unique.values()];
}
