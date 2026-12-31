import type { ReactNode } from "react";

/** Numbers and IP addresses, the long kind with letters too. */
const NUMERIC = /^[\d.:]+$|^[\da-f.]*:[\da-f.]*:[\da-f:.]*$/i;

/** Even digits line up addresses and counts. They also spread the signs between words, as in "svc-admin", so a name goes without. */
export const isNumeric = (words: ReactNode): boolean => typeof words === "number" || (typeof words === "string" && NUMERIC.test(words));
