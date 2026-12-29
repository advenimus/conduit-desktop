import { SegmentedControl } from "../components/SegmentedControl/SegmentedControl";
import { Select } from "../components/Select/Select";
import { Switch } from "../components/Switch/Switch";
import { ICON_PACKS, isIconPackId } from "../icons";
import { COLOR_SCHEMES, isSchemeId } from "../schemes";
import type { CatalogueState } from "./catalogueState";

const MODES = [
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
] as const;

/** The switches over the page. */
export function Toolbar({ state, group, onChange }: { state: CatalogueState; group: string; onChange: (next: Partial<CatalogueState>) => void }) {
  return (
    <header className="flex min-h-tabstrip shrink-0 flex-wrap items-center gap-2 border-b border-hairline bg-canvas px-4 py-1.5">
      <p className="min-w-0 flex-1 truncate text-body text-ink-muted max-lg:hidden">
        {group} <span aria-hidden="true">/</span> <span className="font-medium text-ink">{state.part}</span>
      </p>
      <label className="mr-3 flex shrink-0 items-center gap-2 text-body text-ink-secondary">
        <Switch label="Reduced motion" checked={state.reducedMotion} onChange={(reducedMotion) => onChange({ reducedMotion })} />
        Reduced motion
      </label>
      <Select aria-label="Icon pack" width="sm" value={state.pack} onChange={(e) => isIconPackId(e.target.value) && onChange({ pack: e.target.value })}>
        {ICON_PACKS.map((pack) => (
          <option key={pack.id} value={pack.id}>
            {pack.label}
          </option>
        ))}
      </Select>
      <Select aria-label="Color scheme" width="sm" value={state.scheme} onChange={(e) => isSchemeId(e.target.value) && onChange({ scheme: e.target.value })}>
        {COLOR_SCHEMES.map((scheme) => (
          <option key={scheme.id} value={scheme.id}>
            {scheme.label}
          </option>
        ))}
      </Select>
      <SegmentedControl aria-label="Mode" className="shrink-0" value={state.mode} onChange={(mode) => onChange({ mode })} options={MODES} />
    </header>
  );
}
