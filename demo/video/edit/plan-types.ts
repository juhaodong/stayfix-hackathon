/** Camera key: seconds into the item, centre x and y in source pixels, zoom (1 = whole screen). */
export type Cam = [number, number, number, number];

export type Pane = {
  kind: "phone" | "desk";
  file: string;
  /** Seconds into the file where the item starts. */
  from: number;
  /** Seconds of footage after `from`; the picture holds its last frame beyond that. */
  footage: number;
  srcW: number;
  srcH: number;
  cam: Cam[];
  label?: string;
};

export type Item = {
  layout: "title" | "desk" | "phone" | "split" | "grid" | "qr";
  panes: Pane[];
  cap?: string;
  tag?: string;
  side?: string;
  words?: string[];
  codes?: { label: string; url: string; img: string }[];
};

export type Placed = { item: Item; start: number; frames: number };
export type Plan = { fps: number; total: number; items: Placed[]; audio: { file: string; start: number; frames: number; volume?: number }[] };
