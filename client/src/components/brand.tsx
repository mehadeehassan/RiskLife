import Image from "next/image";
import Link from "next/link";

export function Brand() {
  return (
    <Link
      href="/"
      className="flex items-center gap-2 font-display text-[1.85rem] font-bold tracking-[-.06em]"
    >
      <Image src="/icon.svg" alt="" width={29} height={32} />
      <span>
        Risk<span className="text-primary">Life</span>
      </span>
    </Link>
  );
}
