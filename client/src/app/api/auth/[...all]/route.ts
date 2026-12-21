import { toNextJsHandler } from "better-auth/next-js";
import { forward } from "@/lib/forward";

export const { GET, POST } = toNextJsHandler(forward);
