import { useEffect } from "react";
import {
  COLOR_SCHEMES,
  Tag,
  Button,
  ChoiceCard,
  ChoiceGroup,
  SegmentedControl,
  SettingsRow,
  type SchemePreview,
  type SegmentOption,
} from "@conduit/design-system";
import { DEFAULT_ICON_PACK, ICON_PACKS, Icon, isIconPackId, preloadAllIconPacks, type IconPackId, type SemanticIconName } from "@conduit/design-system/icons";
import type { TabProps } from "../SettingsHelpers";
import PercentSlider from "../PercentSlider";
import { SettingsSheet } from "../SettingsSection";
import { CAPTION, SECTION_LABEL } from "../settings-styles";

const PACK_PREVIEW: ReadonlyArray<SemanticIconName> = ["folder", "terminal", "desktop", "globe", "key", "search", "settings", "cloud"];

// The default leads the list, as it does for the color schemes.
const PACKS_DEFAULT_FIRST = [...ICON_PACKS].sort((a, b) => Number(b.id === DEFAULT_ICON_PACK) - Number(a.id === DEFAULT_ICON_PACK));

type ThemeMode = "dark" | "light" | "system";

const MODE_OPTIONS: ReadonlyArray<SegmentOption<ThemeMode>> = [
  { value: "dark", label: "Dark" },
  { value: "light", label: "Light" },
  { value: "system", label: "System" },
];

function isThemeMode(value: string): value is ThemeMode {
  return MODE_OPTIONS.some((o) => o.value === value);
}

function dispatchThemeChange(detail: Record<string, string>) {
  document.dispatchEvent(new CustomEvent("conduit:theme-change", { detail }));
}

function snapZoom(factor: unknown): number | null {
  if (typeof factor !== "number" || factor < 0.75 || factor > 1.5) return null;
  return Math.round(factor * 20) / 20;
}

export default function AppearanceTab({ settings, setSettings }: TabProps) {
  // Sync ui_scale with the actual zoom factor (covers Cmd+/- and other external changes)
  useEffect(() => {
    window.electron?.invoke?.("get-zoom-factor").then((factor: unknown) => {
      const rounded = snapZoom(factor);
      if (rounded !== null && rounded !== (settings.ui_scale ?? 1)) {
        setSettings((prev) => ({ ...prev, ui_scale: rounded }));
      }
    });
    const unsub = window.electron?.on?.("zoom-factor-changed", (factor: unknown) => {
      const rounded = snapZoom(factor);
      if (rounded !== null) setSettings((prev) => ({ ...prev, ui_scale: rounded }));
    });
    return () => { unsub?.(); };
  }, []);

  const isDark =
    settings.theme === "dark" ||
    (settings.theme === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const scale = settings.ui_scale ?? 1;

  return (
    <div className="space-y-6">
      <IconPackSection
        value={isIconPackId(settings.icon_pack) ? settings.icon_pack : DEFAULT_ICON_PACK}
        onChange={(pack) => {
          setSettings((prev) => ({ ...prev, icon_pack: pack }));
          dispatchThemeChange({ iconPack: pack });
        }}
      />

      <div data-cv-appearance="scheme">
        <label id="appearance-scheme-label" className={`${SECTION_LABEL} mb-2`}>Color scheme</label>
        <ChoiceGroup
          aria-labelledby="appearance-scheme-label"
          value={settings.color_scheme}
          onChange={(scheme) => {
            setSettings((prev) => ({ ...prev, color_scheme: scheme }));
            dispatchThemeChange({ colorScheme: scheme });
          }}
          columns={3}
        >
          {COLOR_SCHEMES.map((scheme) => (
            <ChoiceCard
              key={scheme.id}
              value={scheme.id}
              label={scheme.label}
            >
              <SchemePreviewStrip preview={isDark ? scheme.preview.dark : scheme.preview.light} />
            </ChoiceCard>
          ))}
        </ChoiceGroup>
      </div>

      <SettingsSheet>
        <SettingsRow
          data-cv-appearance="mode"
          title={<label id="appearance-mode-label">Mode</label>}
          control={
            <SegmentedControl
              aria-labelledby="appearance-mode-label"
              options={MODE_OPTIONS}
              value={isThemeMode(settings.theme) ? settings.theme : "system"}
              onChange={(theme) => {
                setSettings((prev) => ({ ...prev, theme }));
                dispatchThemeChange({ theme });
              }}
            />
          }
        />
        <SettingsRow
          data-cv-appearance="scale"
          title="Zoom"
          htmlFor="appearance-ui-scale"
          control={
            // Takes no more height than the title, so the slider does not move under the pointer when Reset comes and goes.
            <span className="-my-1 flex h-control-sm items-center gap-2">
              {scale !== 1 && (
                <Button
                  variant="link"
                  size="sm"
                  onClick={() => {
                    setSettings((prev) => ({ ...prev, ui_scale: 1 }));
                    window.electron?.send?.("set-zoom-factor", 1);
                  }}
                >
                  Reset
                </Button>
              )}
              <span className={CAPTION}>{Math.round(scale * 100)}%</span>
            </span>
          }
          wide
        >
          {/* Zoom changes the whole window, so it is applied only once the person has settled on a number. */}
          <PercentSlider
            id="appearance-ui-scale"
            min={75}
            max={150}
            value={Math.round(scale * 100)}
            onChange={(percent) => setSettings((prev) => ({ ...prev, ui_scale: percent / 100 }))}
            commitKeys
            onCommit={(percent) => window.electron?.send?.("set-zoom-factor", percent / 100)}
          />
        </SettingsRow>
      </SettingsSheet>
    </div>
  );
}

/**
 * Settings > Appearance > Icon pack (spec 5.8): every card previews its own pack, so all packs load on mount.
 * Two columns: eight 16px icons with 8px gaps need 200px, and a third of the 800px dialog leaves about 150px.
 */
function IconPackSection({ value, onChange }: { value: IconPackId; onChange: (pack: IconPackId) => void }) {
  useEffect(() => {
    void preloadAllIconPacks();
  }, []);

  return (
    <div data-cv-appearance="icon-pack">
      <label id="appearance-icon-pack-label" className={`${SECTION_LABEL} mb-2`}>Icon pack</label>
      <ChoiceGroup aria-labelledby="appearance-icon-pack-label" value={value} onChange={onChange} columns={2}>
        {PACKS_DEFAULT_FIRST.map((pack) => (
          <ChoiceCard
            key={pack.id}
            value={pack.id}
            label={
              <span className="inline-flex items-center gap-2">
                {pack.label}
                {pack.id === DEFAULT_ICON_PACK && <Tag tone="neutral">Default</Tag>}
              </span>
            }
            description={pack.description}
          >
            <span className="flex h-8 items-center rounded-md bg-well px-2 text-ink-secondary">
              {/* 184px is eight icons with 8px gaps. In a narrower card the gaps give way, so no icon leaves it. */}
              <span className="flex w-full max-w-46 items-center justify-between">
                {PACK_PREVIEW.map((name) => (
                  <Icon key={name} name={name} pack={pack.id} size={16} className="shrink-0" />
                ))}
              </span>
            </span>
          </ChoiceCard>
        ))}
      </ChoiceGroup>
    </div>
  );
}

/** The scheme's page with its accent and one line of text. */
function SchemePreviewStrip({ preview }: { preview: SchemePreview }) {
  return (
    <span className="flex h-10 items-center gap-1.5 rounded border border-sheet-line px-2" style={{ background: preview.editor }}>
      <span className="h-2 w-5 rounded-full" style={{ background: preview.accent }} />
      <span className="h-1.5 flex-1 rounded-full bg-raised" />
    </span>
  );
}
