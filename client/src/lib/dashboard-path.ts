export function dashboardPath(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 || /[\\\p{Cc}]/u.test(value)) {
    return "/dashboard";
  }
  if (/^\/funding(?:\?|$)/.test(value)) {
    const url = new URL(value, "https://risklife.invalid");
    url.searchParams.delete("_rsc");
    return "/funding" + url.search;
  }
  if (/^\/donation-requests\/[a-f0-9]{24}$/.test(value)) return value;
  if (
    !/^\/dashboard(?:\/(?:profile|create-donation-request|my-donation-requests|all-blood-donation-request|all-users|requests\/[a-f0-9]{24}\/edit))?\/?(?:[?#]|$)/i.test(
      value,
    )
  )
    return "/dashboard";
  const url = new URL(value, "https://risklife.invalid");
  url.searchParams.delete("_rsc");
  return url.pathname.replace(/\/$/, "") + url.search + url.hash;
}
