import { invoke } from "./electron";
import { toast } from "../components/common/Toast";

/** The one label for the way to the plans page. */
export const SEE_PLANS = "See plans";

/** Opens the plans page in the browser. */
export function openPlans(): void {
  invoke("auth_open_pricing").catch((err) => {
    console.error("[plans] could not open the plans page:", err);
    toast.error("Could not open the plans page");
  });
}

/** The toast action for the places a plan stops what the person just tried. */
export const seePlansToastAction = { label: SEE_PLANS, onClick: openPlans } as const;
