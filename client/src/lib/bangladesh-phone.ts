export function normalizeBangladeshPhone(value: string) {
  const input = value.trim().replace(/[ ()-]/g, "");
  const local = input.startsWith("+8801")
    ? `0${input.slice(4)}`
    : input.startsWith("8801")
      ? `0${input.slice(3)}`
      : input;
  return /^01[3-9]\d{8}$/.test(local) ? local : null;
}
