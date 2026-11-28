import React from "react";
import { Composition, getInputProps } from "remotion";
import { ClosingCard, LowerThird, ParallelTests, TitleCard } from "./Assets";
import { Demo, FPS } from "./Demo";
import { Live, type LivePlan } from "./Live";
import type { Plan } from "./plan-types";

const input = getInputProps() as Record<string, any>;
const empty: Plan = { fps: FPS, total: 60, items: [], audio: [] };
const plan: Plan = input.plan ?? empty;
const live: LivePlan = input.live ?? { fps: FPS, total: 60, shots: [], audio: [] };
const seconds = (s: number | undefined, fallback: number) => Math.round((s ?? fallback) * FPS);
const size = { fps: FPS, width: 1920, height: 1080 };

export const Root: React.FC = () => (
  <>
    <Composition id="Demo" component={Demo} durationInFrames={plan.total} {...size} defaultProps={{ plan, withVoice: true }} />
    <Composition id="Live" component={Live} durationInFrames={live.total} {...size} defaultProps={{ plan: live }} />
    <Composition id="ClosingCard" component={ClosingCard} durationInFrames={seconds(input.seconds, 5)} {...size} defaultProps={{ codes: input.codes ?? [], heading: input.heading ?? "Use it now" }} />
    <Composition id="TitleCard" component={TitleCard} durationInFrames={seconds(input.seconds, 4)} {...size} defaultProps={{ tagline: input.tagline ?? "" }} />
    <Composition id="LowerThird" component={LowerThird} durationInFrames={seconds(input.seconds, 4)} {...size} defaultProps={{ eyebrow: input.eyebrow ?? "", title: input.title ?? "" }} />
    <Composition
      id="ParallelTests"
      component={ParallelTests}
      durationInFrames={seconds(input.seconds, 12)}
      {...size}
      defaultProps={{ file: input.file ?? "tests.mp4", tiles: input.tiles ?? [], situations: input.situations ?? 14, speed: input.speed ?? 1, tally: input.tally ?? [], tallyFrom: input.tallyFrom ?? 9 }}
    />
  </>
);
