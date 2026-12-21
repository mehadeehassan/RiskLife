export function validName(value: unknown): value is string {
  return (
    typeof value === "string" && !!value.trim() && value.length <= 100 && !/\p{Cc}/u.test(value)
  );
}
