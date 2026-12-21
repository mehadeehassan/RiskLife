export function validName(value: unknown): value is string {
  return (
    typeof value === "string" && !!value.trim() && value.length <= 100 && !/\p{Cc}/u.test(value)
  );
}

export function normalizeBangladeshPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const input = value.trim().replace(/[ ()-]/g, "");
  const local = input.startsWith("+8801")
    ? `0${input.slice(4)}`
    : input.startsWith("8801")
      ? `0${input.slice(3)}`
      : input;
  return /^01[3-9]\d{8}$/.test(local) ? local : null;
}
