"use client";

import { useState } from "react";
import { LogOut } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

export function Logout() {
  const [state, setState] = useState<"idle" | "busy" | "failed">("idle");

  async function signOut() {
    if (state === "busy") return;
    setState("busy");
    try {
      const { data, error } = await authClient.signOut();
      if (error || !data?.success) return setState("failed");
      if ("BroadcastChannel" in window) {
        const channel = new BroadcastChannel("risklife-session");
        channel.postMessage("logout");
        channel.close();
      }
      // Discard the client router cache and all in-memory user data.
      window.location.replace("/login?reason=logout");
    } catch {
      setState("failed");
    }
  }

  return (
    <div>
      <Button variant="outline" className="w-full" onClick={signOut} disabled={state === "busy"}>
        <LogOut />
        {state === "busy" ? "Logging out…" : "Log out"}
      </Button>
      {state === "failed" && (
        <p role="alert" className="mt-2 text-sm text-destructive">
          Could not confirm logout. Please retry.
        </p>
      )}
    </div>
  );
}
