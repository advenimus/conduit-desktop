import { Button } from "@conduit/design-system";
import { openPlans, SEE_PLANS } from "../../lib/plans";

/** The only way the desktop app points at the plans page: a quiet link where a plan locks a feature. */
export default function SeePlansLink({ className }: { className?: string }) {
  return (
    <Button data-cv-see-plans="" variant="link" size="sm" className={className} onClick={openPlans}>
      {SEE_PLANS}
    </Button>
  );
}
