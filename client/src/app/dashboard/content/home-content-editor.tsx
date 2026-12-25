"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/fields";
import { getAuthToken } from "@/lib/auth-client";
import { apiBase } from "@/lib/identity";
import { toast } from "@/lib/toast-store";

type HomeContent = { title: string; body: string; version: number };

export function HomeContentEditor() {
  const [content, setContent] = useState<HomeContent>();
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      setError("");
      try {
        const response = await fetch(apiBase + "/content/home", {
          cache: "no-store",
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
        });
        const value: unknown = await response.json();
        const record =
          typeof value === "object" && value !== null
            ? (value as Record<string, unknown>)
            : null;
        if (
          !response.ok ||
          !record ||
          typeof record.title !== "string" ||
          typeof record.body !== "string" ||
          typeof record.version !== "number"
        )
          throw new Error("Could not load homepage content.");
        const result: HomeContent = {
          title: record.title,
          body: record.body,
          version: record.version,
        };
        if (!controller.signal.aborted) {
          setContent(result);
          setTitle(result.title);
          setBody(result.body);
        }
      } catch (failure) {
        if (!controller.signal.aborted)
          setError(failure instanceof Error ? failure.message : "Could not load homepage content.");
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!content || saving) return;
    setSaving(true);
    setError("");
    try {
      const session = await getAuthToken();
      if (!session.data?.token) throw new Error("Please sign in again.");
      const response = await fetch(apiBase + "/content/home", {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + session.data.token,
          "Content-Type": "application/json",
        },
        cache: "no-store",
        body: JSON.stringify({ title, body, version: content.version }),
        signal: AbortSignal.timeout(8000),
      });
      const value: unknown = await response.json();
      const record =
        typeof value === "object" && value !== null
          ? (value as Record<string, unknown>)
          : null;
      if (!response.ok)
        throw new Error(
          record && typeof record.error === "string"
            ? record.error
            : "Could not save homepage content.",
        );
      if (
        !record ||
        typeof record.title !== "string" ||
        typeof record.body !== "string" ||
        typeof record.version !== "number"
      )
        throw new Error("The server returned invalid homepage content.");
      const saved: HomeContent = {
        title: record.title,
        body: record.body,
        version: record.version,
      };
      setContent(saved);
      setTitle(saved.title);
      setBody(saved.body);
      toast.success("Homepage content published.", { id: "home-content-save" });
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Could not save homepage content.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section aria-labelledby="content-title" className="space-y-5">
      <div>
        <p className="eyebrow">Admin content</p>
        <h2 id="content-title" className="display mt-2 text-4xl">Homepage feature</h2>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Publish the title and short introduction shown above the public donation requests.
        </p>
      </div>
      {error && (
        <Card role="alert" className="flex flex-wrap items-center justify-between gap-3">
          <span>{error}</span>
          <Button type="button" variant="outline" onClick={() => setAttempt((value) => value + 1)}>
            Retry
          </Button>
        </Card>
      )}
      {content && (
        <Card>
          <form onSubmit={save} className="grid gap-5">
            <label className="grid gap-2 text-sm font-semibold">
              Title
              <Input
                value={title}
                maxLength={80}
                required
                onChange={(event) => setTitle(event.target.value)}
              />
            </label>
            <label className="grid gap-2 text-sm font-semibold">
              Introduction
              <Textarea
                value={body}
                maxLength={500}
                rows={5}
                required
                onChange={(event) => setBody(event.target.value)}
              />
            </label>
            <div className="flex justify-end">
              <Button type="submit" disabled={saving}>
                {saving ? "Publishing…" : "Publish content"}
              </Button>
            </div>
          </form>
        </Card>
      )}
      {!content && !error && <Card role="status">Loading homepage content…</Card>}
    </section>
  );
}
