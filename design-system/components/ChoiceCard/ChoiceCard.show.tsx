import { useState } from "react";
import { forced, type Show } from "../../catalogue/show";
import { Icon } from "../../icons";
import { COLOR_SCHEMES } from "../../schemes";
import { Tag } from "../Tag/Tag";
import { ChoiceCard, ChoiceGroup } from "./ChoiceCard";

const PREVIEW = ["folder", "terminal", "desktop", "globe", "key", "search"] as const;

function States() {
  return (
    <div className="w-full max-w-content">
      <ChoiceGroup aria-label="States" value="on" onChange={() => {}} columns={3}>
        <ChoiceCard value="off" label="Rest" description="Clean line icons" />
        <ChoiceCard value="on" label="Chosen" description="Clean line icons" />
        <ChoiceCard value="hover" label="Hover" description="Clean line icons" {...forced("hover")} />
        <ChoiceCard value="pressed" label="Pressed" description="Clean line icons" {...forced("hover", "active")} />
        <ChoiceCard value="focus" label="Focus" description="Clean line icons" {...forced("focus")} />
        <ChoiceCard value="disabled" label="Disabled" description="Clean line icons" disabled />
      </ChoiceGroup>
    </div>
  );
}

function IconPacks() {
  const [pack, setPack] = useState("phosphor");
  const packs = [
    { id: "phosphor", label: "Phosphor", description: "Soft, rounded icons" },
    { id: "lucide", label: "Lucide", description: "Clean line icons" },
  ] as const;
  return (
    <div className="flex w-full max-w-[520px] flex-col gap-2">
      <span className="text-body font-medium text-ink">Icon pack</span>
      <ChoiceGroup aria-label="Icon pack" value={pack} onChange={setPack} columns={2}>
        {packs.map(({ id, label, description }) => (
          <ChoiceCard
            key={id}
            value={id}
            description={description}
            label={
              <span className="inline-flex items-center gap-2">
                {label}
                {id === "phosphor" && <Tag tone="neutral">Default</Tag>}
              </span>
            }
          >
            <span className="flex h-8 items-center gap-2 rounded-md bg-well px-2 text-ink-secondary">
              {PREVIEW.map((name) => (
                <Icon key={name} name={name} pack={id} size={16} className="shrink-0" />
              ))}
            </span>
          </ChoiceCard>
        ))}
      </ChoiceGroup>
    </div>
  );
}

function Strip({ colors }: { colors: { editor: string; accent: string } }) {
  return (
    <span className="flex h-10 items-center gap-1.5 rounded border border-line px-2" style={{ background: colors.editor }}>
      <span className="h-2 w-5 rounded-full" style={{ background: colors.accent }} />
      <span className="h-1.5 flex-1 rounded-full bg-raised" />
    </span>
  );
}

function Schemes() {
  const [scheme, setScheme] = useState("modern");
  return (
    <div className="w-full max-w-[520px]">
      <ChoiceGroup aria-label="Color scheme" value={scheme} onChange={setScheme} columns={3}>
        {COLOR_SCHEMES.map(({ id, label, preview }) => (
          <ChoiceCard key={id} value={id} label={label}>
            <span className="block dark:hidden">
              <Strip colors={preview.light} />
            </span>
            <span className="hidden dark:block">
              <Strip colors={preview.dark} />
            </span>
          </ChoiceCard>
        ))}
      </ChoiceGroup>
    </div>
  );
}

const show: Show = {
  group: "Choices",
  summary: "One of a few answers that a small picture explains better than words.",
  examples: [
    { title: "States", note: "The chosen card has a stronger line and a check mark.", on: ["sheet", "overlay"], render: States },
    { title: "Icon packs", note: "The cards line up with their label.", on: "overlay", render: IconPacks },
    { title: "Color schemes", on: "overlay", render: Schemes },
  ],
};

export default show;
