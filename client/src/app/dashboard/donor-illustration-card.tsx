import { RiskLifeIllustration } from '@/components/risklife-illustration';
import { Droplet, Heart } from 'lucide-react';
import styles from './donor-illustration-card.module.css';

export function DonorIllustrationCard() {
  return (
    <section className={styles.card} aria-labelledby="donor-illustration-title">
      <div className={styles.artwork}>
        <span className={`${styles.decoration} ${styles.heart}`} aria-hidden="true">
          <Heart fill="currentColor" strokeWidth={1.5} />
        </span>
        <span className={`${styles.decoration} ${styles.drop}`} aria-hidden="true">
          <Droplet fill="currentColor" strokeWidth={1.5} />
        </span>
        <span className={`${styles.orb} ${styles.orbOne}`} aria-hidden="true" />
        <span className={`${styles.orb} ${styles.orbTwo}`} aria-hidden="true" />
        <RiskLifeIllustration
          variant="impact"
          className={`${styles.illustration} max-w-48 sm:max-w-none`}
        />
      </div>
      <div className={styles.copy}>
        <h3 id="donor-illustration-title" className={styles.title}>
          Donate Blood, Save Lives
        </h3>
        <p className={styles.caption}>
          Your small contribution can give someone another chance at life.
        </p>
      </div>
    </section>
  );
}
