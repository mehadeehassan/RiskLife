import { Droplet } from "lucide-react";

export default async function Home() {
  if (process.env.NODE_ENV === "development") {
    const { DesignPreview } = await import("./design-preview");
    return <DesignPreview />;
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-4 px-6 text-center">
      <h1 className="flex items-center gap-2 text-5xl font-semibold tracking-tight sm:text-6xl">
        <Droplet aria-hidden="true" className="size-[0.9em] fill-current text-primary" />
        RiskLife
      </h1>
      <p className="text-muted-foreground">Blood Donation Management Platform</p>
    </main>
  );
}
