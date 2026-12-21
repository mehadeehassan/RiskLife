import Image from "next/image";
import { HeartPulse } from "lucide-react";
import styles from "./hero-visual.module.css";

export function HeroVisual() {
  return (
    <figure className={styles.frame} data-testid="homepage-donor-visual">
      <div className={styles.photo}>
        <Image
          alt="A donor receiving care in a community clinic."
          className={styles.image}
          height={1200}
          preload
          sizes="(min-width: 1280px) 540px, (min-width: 768px) 48vw, calc(100vw - 2rem)"
          src="/community.webp"
          width={1200}
        />
        <svg
          aria-hidden="true"
          className={styles.linework}
          fill="none"
          viewBox="0 0 600 600"
        >
          <circle cx="300" cy="300" r="260" />
          <circle cx="300" cy="300" r="236" />
          <path d="M56 420c74-105 138 88 228-24s158-97 260-25" />
          <circle className={styles.dot} cx="542" cy="371" r="7" />
        </svg>
      </div>
      <figcaption className={styles.caption}>
        <span className={styles.icon} aria-hidden="true">
          <HeartPulse size={22} />
        </span>
        <span>
          <span className={styles.eyebrow}>Every drop matters</span>
          <span className={styles.message}>Care travels through a community.</span>
        </span>
      </figcaption>
    </figure>
  );
}
