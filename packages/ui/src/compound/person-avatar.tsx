import { useId, useState } from "react";

import { cn } from "../lib/utils";

/**
 * A person's avatar. Their photo when they have one (`avatarUrl`), else an
 * illustrated face drawn here from their first name, always the same for the same person (two people
 * with one first name share a face): a background,
 * skin and hair tone, a hair style and sometimes glasses, from the `--avatar-*` tokens (dark mode
 * changes the background). A photo that does not load falls back to the drawing. No service, no
 * library. Fixie keeps its own mark.
 */
export function PersonAvatar({ name, avatarUrl, className, title }: { name: string; avatarUrl?: string | null; className?: string; title?: string }) {
  const [broken, setBroken] = useState(false);
  if (avatarUrl && !broken)
    return <img src={avatarUrl} alt="" aria-hidden={title ? undefined : true} title={title} onError={() => setBroken(true)} className={cn("size-8 shrink-0 rounded-full object-cover", className)} />;
  return <Face name={name} title={title} className={className} />;
}

/** FNV-1a: a small, stable number from a name. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** The look a name gets: each trait from its own bits of the hash, so neighbours differ in more than one way. */
export function faceOf(name: string) {
  // By first name: the console knows "Lena Meyer", the guest app only "Lena"; both draw the same face.
  const h = hash((name.trim().split(/\s+/)[0] ?? "").toLowerCase());
  return {
    bg: (h % 5) + 1,
    skin: ((h >>> 3) % 4) + 1,
    hair: ((h >>> 6) % 4) + 1,
    style: (h >>> 9) % 5,
    shirt: ((h >>> 12) % 4) + 1,
    glasses: (h >>> 15) % 4 === 0,
  };
}

const HAIR: Record<number, string> = {
  // Short.
  0: "M11.5 18C11 10 16 7.5 20 7.5S29 10.5 28.5 18C27 14 24 12.5 20 12.5S13 14 11.5 18Z",
  // Long, framing the face.
  1: "M10.5 19C10.5 9.5 15 7 20 7S29.5 9.5 29.5 19L30 31H26.5V18.5C25.5 14.5 23 13 20 13S14.5 14.5 13.5 18.5V31H10Z",
  // A bun on top of short hair.
  2: "M11.5 18C11 10.5 16 8 20 8S29 10.5 28.5 18C27 14.5 24 13 20 13S13 14.5 11.5 18ZM20 2.5A3.8 3.8 0 1 1 19.99 2.5Z",
  // Very short: a cap of hair.
  3: "M12 16C13 11 16.5 9.5 20 9.5S27 11 28 16C26 13.5 23.5 12.5 20 12.5S14 13.5 12 16Z",
};

function Face({ name, title, className }: { name: string; title?: string; className?: string }) {
  const f = faceOf(name);
  const clip = useId();
  const hair = `var(--avatar-hair-${f.hair})`;
  return (
    <svg viewBox="0 0 40 40" role={title ? "img" : undefined} aria-label={title} aria-hidden={title ? undefined : true} className={cn("size-8 shrink-0 rounded-full", className)}>
      {title && <title>{title}</title>}
      <clipPath id={clip}>
        <circle cx="20" cy="20" r="20" />
      </clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect width="40" height="40" fill={`var(--avatar-bg-${f.bg})`} />
        <ellipse cx="20" cy="44" rx="15" ry="11" fill={`var(--avatar-shirt-${f.shirt})`} />
        <rect x="17" y="25" width="6" height="7" rx="2" fill={`var(--avatar-skin-${f.skin})`} />
        <ellipse cx="20" cy="19" rx="8.5" ry="9.5" fill={`var(--avatar-skin-${f.skin})`} />
        {f.style === 4 ? (
          // Curly: soft circles over the top.
          <g fill={hair}>
            <circle cx="13" cy="15" r="3.6" />
            <circle cx="15.5" cy="11" r="4" />
            <circle cx="20" cy="9.5" r="4.2" />
            <circle cx="24.5" cy="11" r="4" />
            <circle cx="27" cy="15" r="3.6" />
          </g>
        ) : (
          <path d={HAIR[f.style]} fill={hair} />
        )}
        <circle cx="16.6" cy="19.6" r="1.15" fill="var(--avatar-line)" />
        <circle cx="23.4" cy="19.6" r="1.15" fill="var(--avatar-line)" />
        <path d="M17.6 23.4Q20 25.4 22.4 23.4" fill="none" stroke="var(--avatar-line)" strokeWidth="1.2" strokeLinecap="round" />
        {f.glasses && (
          <g fill="none" stroke="var(--avatar-line)" strokeWidth="0.9">
            <circle cx="16.6" cy="19.6" r="2.7" />
            <circle cx="23.4" cy="19.6" r="2.7" />
            <path d="M19.3 19.6h1.4" />
          </g>
        )}
      </g>
    </svg>
  );
}
