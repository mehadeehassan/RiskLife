import Image from "next/image";
import { cn } from "@/lib/utils";

export function DonationIllustration({ sizes, className, preload = false }: {
  sizes: string;
  className?: string;
  preload?: boolean;
}) {
  return (
    <Image
      src="/images/donate-blood-save-lives.png"
      alt="A red heart connected to a blood bag labeled “Donate Blood, Save Lives”."
      width={1536}
      height={1024}
      sizes={sizes}
      preload={preload}
      className={cn("mx-auto h-auto w-full rounded-2xl object-contain shadow-card sm:rounded-3xl", className)}
    />
  );
}
