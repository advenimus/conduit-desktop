import type { ComponentPropsWithRef } from "react";
import { COLOR_TRANSITION, cx } from "../shared/cx";
import { DISABLED } from "../shared/surfaces";

/** Leaves the app: a real link, which opens in the browser. */
interface TextLinkToPage extends ComponentPropsWithRef<"a"> {
  href: string;
}

/** Stays in the app: a button that looks like a word. */
interface TextLinkInApp extends ComponentPropsWithRef<"button"> {
  href?: undefined;
}

export type TextLinkProps = TextLinkToPage | TextLinkInApp;

const LOOK = cx(
  "rounded text-left text-link underline underline-offset-2 wrap-break-word focus-ring-outside hover:text-link-hover focus-visible:outline-offset-2",
  COLOR_TRANSITION,
);

const leavesApp = (props: TextLinkProps): props is TextLinkToPage => props.href !== undefined;

/** A few words inside a sentence that lead somewhere, underlined at all times. It takes the size and weight of the words around it. */
export function TextLink(props: TextLinkProps) {
  if (leavesApp(props)) {
    const { className, ...rest } = props;
    return <a target="_blank" rel="noopener noreferrer" className={cx(LOOK, className)} {...rest} />;
  }
  const { className, href: _href, type = "button", ...rest } = props;
  return <button type={type} className={cx(LOOK, DISABLED, className)} {...rest} />;
}
