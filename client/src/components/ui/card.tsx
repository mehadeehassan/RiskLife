import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export function Card({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="card"
      className={cn(
        "rounded-3xl border bg-card p-gutter text-card-foreground shadow-card sm:p-panel",
        className,
      )}
      {...props}
    />
  );
}
