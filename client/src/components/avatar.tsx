"use client";

import Image from "next/image";
import { useState } from "react";
import type { Actor } from "@/lib/identity";
import { cn } from "@/lib/utils";

export function Avatar({
  user,
  preview,
  className,
}: {
  user: Pick<Actor, "name" | "image">;
  preview?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState("");
  const src = preview || user.image;
  const initials = user.name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
  return (
    <span
      className={cn(
        "grid size-11 shrink-0 place-items-center overflow-hidden rounded-full bg-primary/10 font-bold text-primary",
        className,
      )}
    >
      {src && src !== failed ? (
        <Image
          unoptimized
          src={src}
          width={112}
          height={112}
          className="size-full object-cover"
          alt={preview ? "Selected photo" : `${user.name} profile photo`}
          onError={() => setFailed(src)}
        />
      ) : (
        <span aria-hidden="true">{initials}</span>
      )}
    </span>
  );
}
