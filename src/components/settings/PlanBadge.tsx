import type { ComponentPropsWithoutRef } from "react";
import { Badge } from "../ui";
import { PRO_AND_TEAM } from "../../lib/planCopy";

/** The pill beside a Pro feature's title; every screen that gates a feature by plan uses it. */
export default function PlanBadge(props: Omit<ComponentPropsWithoutRef<typeof Badge>, "tone" | "children">) {
  return (
    <Badge data-cv-plan-badge="" tone="accent" {...props}>
      {PRO_AND_TEAM}
    </Badge>
  );
}
