import Image from "next/image";
import Link from "next/link";

export function Brand() {
  return (
    <Link href="/" className="flex items-center gap-2 text-2xl font-bold tracking-tight">
      <Image src="/icon.svg" alt="" width={29} height={32} />
      <span>
        Risk<span className="text-primary">Life</span>
      </span>
    </Link>
  );
}
