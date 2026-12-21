import styles from "./request-ambient-glow.module.css";

export function RequestAmbientGlow() {
  return <span aria-hidden="true" data-request-ambient-glow="" className={styles.glow} />;
}
