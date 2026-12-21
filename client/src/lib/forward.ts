// The shared Atlas pool and the only signing authority live in Express.
export async function forward(request: Request) {
  const started = Date.now();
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
    const id = upstream.headers.get("x-request-id");
    if (id) response.headers.set("X-Request-ID", id);
    for (const cookie of upstream.headers.getSetCookie())
      response.headers.append("Set-Cookie", cookie);
    return response;
  } catch (error) {
    if (url.pathname === "/api/uploads/avatar") {
      const timeout = error instanceof Error && error.name === "TimeoutError";
      const requestId = crypto.randomUUID();
      const status = timeout ? 504 : 503;
      console.warn(
        JSON.stringify({
          requestId,
          stage: "forward",
          status,
          upstreamStatus: null,
          category: timeout ? "timeout" : "transport",
          message: "Upload API unreachable.",
          elapsedMs: Date.now() - started,
        }),
      );
      return Response.json(
        { error: "Upload API unavailable.", code: "AVATAR_FORWARD_FAILED" },
        { status, headers: { "X-Request-ID": requestId } },
      );
    }
    return Response.json({ error: "Authentication unavailable" }, { status: 503 });
  }
}
