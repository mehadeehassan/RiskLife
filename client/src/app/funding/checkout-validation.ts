export function validAmount(value: string) {
  return /^[1-9]\d{0,5}(?:\.\d{1,2})?$/.test(value) && Number(value) >= 10 && Number(value) <= 500000;
}

export function validPayerName(value: string) {
  const name = value.trim();
  return !!name && name.length <= 50 && !/\p{Cc}/u.test(name) && /[\p{L}\p{N}]/u.test(name);
}

export function validPayerEmail(value: string) {
  return value.length <= 50 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value);
}
