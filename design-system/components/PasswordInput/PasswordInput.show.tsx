import { useEffect, useRef, type ReactNode } from "react";
import { Force, Labeled, forced, type Show } from "../../catalogue/show";
import { FormField } from "../FormField/FormField";
import { PasswordInput } from "./PasswordInput";

/** Presses the eye once, to draw the field with its letters showing. */
function Shown({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const pressed = useRef(false);
  useEffect(() => {
    if (pressed.current) return;
    pressed.current = true;
    ref.current?.querySelector("button")?.click();
  }, []);
  return (
    <div ref={ref} className="contents">
      {children}
    </div>
  );
}

function States() {
  return (
    <div className="grid w-full max-w-content grid-cols-2 gap-5">
      <Labeled label="Empty">
        <PasswordInput aria-label="Empty" placeholder="Enter master password" />
      </Labeled>
      <Labeled label="Hidden">
        <PasswordInput aria-label="Hidden" defaultValue="correct horse battery" />
      </Labeled>
      <Labeled label="Shown">
        <Shown>
          <PasswordInput aria-label="Shown" defaultValue="correct horse battery" />
        </Shown>
      </Labeled>
      <Labeled label="Focus">
        <PasswordInput aria-label="Focus" defaultValue="correct horse" {...forced("focus")} />
      </Labeled>
      <Labeled label="Eye under the pointer">
        <Force states={["hover"]} on="button">
          <PasswordInput aria-label="Eye hover" defaultValue="correct horse" />
        </Force>
      </Labeled>
      <Labeled label="Eye with the keyboard on it">
        <Force states={["focus"]} on="button">
          <PasswordInput aria-label="Eye focus" defaultValue="correct horse" />
        </Force>
      </Labeled>
      <Labeled label="Invalid">
        <PasswordInput aria-label="Invalid" invalid defaultValue="horse" />
      </Labeled>
      <Labeled label="Disabled">
        <PasswordInput aria-label="Disabled" disabled defaultValue="correct horse" />
      </Labeled>
      <Labeled label="Long, shown">
        <Shown>
          <PasswordInput aria-label="Long" defaultValue="correct horse battery staple for the accounting team's server" />
        </Shown>
      </Labeled>
    </div>
  );
}

function NewPassword() {
  return (
    <div className="flex w-[400px] flex-col gap-4">
      <FormField label="New password" description="At least 12 characters.">
        <PasswordInput defaultValue="correct horse battery" />
      </FormField>
      <FormField label="Confirm password" error="Passwords do not match">
        <PasswordInput defaultValue="correct horse batter" />
      </FormField>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "A secret a person types, with a button that shows it.",
  examples: [
    { title: "States", on: ["sheet", "overlay"], render: States },
    { title: "In a dialog's form", on: "overlay", render: NewPassword },
  ],
};

export default show;
