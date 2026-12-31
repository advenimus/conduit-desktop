import { Column, Labeled, type Show } from "../../catalogue/show";
import { FormField } from "../FormField/FormField";
import { Select } from "../Select/Select";
import { FIELD_LABEL_CLASS, FieldLabel } from "../Text/Text";
import { TextInput } from "../TextInput/TextInput";
import { RequiredMark } from "./RequiredMark";

function AfterALabel() {
  return (
    <Column className="max-w-96 gap-5">
      <Labeled label="On its own">
        <FieldLabel>
          Name
          <RequiredMark />
        </FieldLabel>
      </Labeled>
      <Labeled label="Over a group of controls">
        <div>
          <span className={`mb-1 ${FIELD_LABEL_CLASS}`}>
            Gateway
            <RequiredMark />
          </span>
          <Select aria-label="Gateway">
            <option>Office gateway</option>
          </Select>
        </div>
      </Labeled>
    </Column>
  );
}

function InAForm() {
  return (
    <div className="flex w-[400px] flex-col gap-4">
      <FormField label="Name" required>
        <TextInput placeholder="Production server" />
      </FormField>
      <FormField label="Host">
        <TextInput placeholder="192.168.1.1" />
      </FormField>
    </div>
  );
}

const show: Show = {
  group: "Fields",
  summary: "The mark after the label of a field that must be filled in.",
  examples: [
    { title: "After a label", on: ["sheet", "overlay"], render: AfterALabel },
    { title: "In a dialog's form", note: "Only the field that must be filled in has it.", on: "overlay", render: InAForm },
  ],
};

export default show;
