"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input, Textarea } from "@/components/ui/fields";
import { Container } from "@/components/container";
import { apiBase } from "@/lib/identity";
import { toast } from "@/lib/toast-store";

export function ContactSection() {
  const [loading, setLoading] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [success, setSuccess] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (loading) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const body = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      message: String(data.get("message") ?? ""),
    };
    setLoading(true);
    setErrors({});
    setSuccess("");
    try {
      const response = await fetch(apiBase + "/contact", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        cache: "no-store",
        signal: AbortSignal.timeout(8000),
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok) {
        if (payload?.fields) setErrors(payload.fields);
        throw new Error(payload?.error ?? "Couldn’t send your message.");
      }
      form.reset();
      setSuccess("Your message has been sent.");
      toast.success("Message sent.");
    } catch (error) {
      const message = error instanceof Error ? error.message : "Couldn’t send your message.";
      toast.error(message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <section id="contact" className="border-t bg-card py-16 lg:py-20">
      <Container className="grid gap-8 md:grid-cols-[.75fr_1fr]">
        <div>
          <p className="eyebrow">Contact us</p>
          <h2 className="display mt-4 text-4xl sm:text-5xl">Need help or want to say hello?</h2>
          <p className="mt-4 max-w-md leading-relaxed text-muted-foreground">
            Send a message to the RiskLife team. For urgent medical or blood needs, contact the hospital or emergency services directly.
          </p>
          <p className="mt-5 font-semibold">
            Phone: <a className="text-primary underline" href="tel:CONTACT_NUMBER_PLACEHOLDER">CONTACT_NUMBER_PLACEHOLDER</a>
          </p>
        </div>
        <form onSubmit={submit} className="grid gap-4 rounded-3xl border bg-background p-5 shadow-card sm:p-7" noValidate>
          <label className="grid gap-1.5 text-sm font-semibold" htmlFor="contact-name">
            Name
            <Input id="contact-name" name="name" maxLength={100} aria-invalid={!!errors.name} aria-describedby={errors.name ? "contact-name-error" : undefined} />
          </label>
          {errors.name && <p id="contact-name-error" className="text-sm text-destructive">{errors.name}</p>}
          <label className="grid gap-1.5 text-sm font-semibold" htmlFor="contact-email">
            Email
            <Input id="contact-email" name="email" type="email" maxLength={254} aria-invalid={!!errors.email} aria-describedby={errors.email ? "contact-email-error" : undefined} />
          </label>
          {errors.email && <p id="contact-email-error" className="text-sm text-destructive">{errors.email}</p>}
          <label className="grid gap-1.5 text-sm font-semibold" htmlFor="contact-message">
            Message
            <Textarea id="contact-message" name="message" maxLength={2000} aria-invalid={!!errors.message} aria-describedby={errors.message ? "contact-message-error" : undefined} />
          </label>
          {errors.message && <p id="contact-message-error" className="text-sm text-destructive">{errors.message}</p>}
          {success && <p role="status" className="text-sm font-semibold text-green-700">{success}</p>}
          <Button type="submit" disabled={loading} className="w-full sm:w-auto sm:justify-self-end">
            {loading ? "Sending…" : "Send message"}
          </Button>
        </form>
      </Container>
    </section>
  );
}
