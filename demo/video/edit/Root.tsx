import React from "react";
import { Composition, getInputProps } from "remotion";
import { Demo, FPS } from "./Demo";
import type { Plan } from "./plan-types";

const empty: Plan = { fps: FPS, total: 60, items: [], audio: [] };
const plan = (getInputProps() as { plan?: Plan }).plan ?? empty;

export const Root: React.FC = () => (
  <>
    <Composition id="Demo" component={Demo} durationInFrames={plan.total} fps={FPS} width={1920} height={1080} defaultProps={{ plan, withVoice: true }} />
  </>
);
