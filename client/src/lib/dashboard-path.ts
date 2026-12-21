export function dashboardPath(value: unknown) {
  if (typeof value !== "string" || value.length > 2048 || /[\\\p{Cc}]/u.test(value)) {
    return "/dashboard";
  }
  // Only known dashboard pages may be return destinations. Extend with future routes.
  if (
    !/^\/dashboard(?:\/(?:profile|create-donation-request|my-donation-requests|all-blood-donation-request|requests\/[a-f0-9]{24}\/edit))?\/?(?:[?#]|$)/i.test(
      value,
    )
  )
    return "/dashboard";
  const url = new URL(value, "https://risklife.invalid");
  url.searchParams.delete("_rsc");
  return url.pathname.replace(/\/$/, "") + url.search + url.hash;
}
