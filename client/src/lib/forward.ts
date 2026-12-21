// The shared Atlas pool and the only signing authority live in Express.
export async function forward(request: Request) {
  const url = new URL(request.url);
  const base = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000/api";
  const headers = new Headers();
  for (const name of ["content-type", "origin", "cookie", "sec-fetch-site", "authorization"]) {
    const value = request.headers.get(name);
    if (value) headers.set(name, value);
  }
  const write = request.method === "POST" || request.method === "PATCH";
  if (write && !headers.has("origin")) {
    return Response.json({ error: "Forbidden" }, { status: 403 });
  }

  try {
    const upstream = await fetch(base + url.pathname.slice(4) + url.search, {
      method: request.method,
      headers,
      body: write ? request.body : undefined,
      duplex: "half",
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(20000),
    } as RequestInit);
    const response = new Response(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
    });
    for (const cookie of upstream.headers.getSetCookie())
      response.headers.append("Set-Cookie", cookie);
    return response;
  } catch {
    return Response.json({ error: "Authentication unavailable" }, { status: 503 });
  }
}
