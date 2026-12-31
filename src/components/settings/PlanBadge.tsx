import type { ComponentPropsWithoutRef } from "react";
import { Tag } from "@conduit/design-system";
import { PRO_AND_TEAM } from "../../lib/planCopy";

/** The pill beside a Pro feature's title; every screen that gates a feature by plan uses it. */
export default function PlanBadge(props: Omit<ComponentPropsWithoutRef<typeof Tag>, "tone" | "children">) {
  return (
    <Tag data-cv-plan-badge="" tone="info" {...props}>
      {PRO_AND_TEAM}
    </Tag>
  );
}
