import { NextResponse, type NextRequest } from "next/server";

// Layouts don't receive searchParams. Carry the actual destination, never identity.
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-dashboard-path", request.nextUrl.pathname + request.nextUrl.search);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/dashboard/:path*", "/funding"] };
