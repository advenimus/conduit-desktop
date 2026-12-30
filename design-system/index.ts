// Every shared part. README.md says which to use for what.
export { cx, COLOR_TRANSITION } from "./components/shared/cx";
export { IconSlot, type IconSource } from "./components/shared/IconSlot";
export { prefersReducedMotion } from "./components/shared/reducedMotion";
export { titleWhenCut } from "./components/shared/cutTitle";
export { isNumeric } from "./components/shared/numeric";
export { useLayer, useEscapeLayer, type LayerOptions } from "./components/shared/layers";

export { Button, type ButtonProps, type ButtonSize, type ButtonVariant } from "./components/Button/Button";
export { IconButton, type IconButtonProps, type IconButtonSize, type IconButtonTone } from "./components/IconButton/IconButton";
export { TextLink, type TextLinkProps } from "./components/TextLink/TextLink";

export { TextInput, type TextInputProps, type TextInputSize } from "./components/TextInput/TextInput";
export { Textarea, type TextareaProps } from "./components/Textarea/Textarea";
export { PasswordInput, type PasswordInputProps } from "./components/PasswordInput/PasswordInput";
export { SearchInput, type SearchInputProps } from "./components/SearchInput/SearchInput";
export { FormField, type FormFieldProps } from "./components/FormField/FormField";
export { RequiredMark } from "./components/RequiredMark/RequiredMark";
export { Select, type SelectProps } from "./components/Select/Select";
export { PickerField, type PickerFieldProps } from "./components/PickerField/PickerField";

export { Checkbox, type CheckboxProps } from "./components/Checkbox/Checkbox";
export { Radio, RadioGroup, type RadioProps, type RadioGroupProps } from "./components/Radio/Radio";
export { Switch, type SwitchProps } from "./components/Switch/Switch";
export { Slider, type SliderProps } from "./components/Slider/Slider";

export { Tabs, TabPanel, tabId, tabPanelId, type TabItem, type TabsProps, type TabsVariant, type TabPanelProps } from "./components/Tabs/Tabs";
export { SegmentedControl, type SegmentOption, type SegmentedControlProps } from "./components/SegmentedControl/SegmentedControl";
export { NavList, type NavEntry, type NavGroup, type NavItem, type NavLabel, type NavListProps } from "./components/NavList/NavList";
export { SubTab, SubTabList, type SubTabProps, type SubTabListProps } from "./components/SubTabs/SubTabs";

export { Dialog, DialogBody, DialogFooter, DialogHeader, type DialogLayer, type DialogProps, type DialogSize, type DialogTone } from "./components/Dialog/Dialog";
export { Popover, overlapsSessionArea, type PopoverPlacement, type PopoverProps } from "./components/Popover/Popover";
export { Menu, MenuHeader, MenuItem, MenuSeparator, type MenuItemProps, type MenuProps } from "./components/Menu/Menu";

export { Tag, CountBadge, type TagProps, type TagTone, type CountBadgeProps, type CountBadgeTone } from "./components/Tag/Tag";
export { StatusDot, StatusText, type StatusDotProps, type StatusDotState, type StatusTextProps, type StatusTone } from "./components/StatusDot/StatusDot";
export { Kbd } from "./components/Kbd/Kbd";
export { Spinner, type SpinnerProps } from "./components/Spinner/Spinner";
export { ProgressBar, type ProgressBarProps, type ProgressBarTone } from "./components/ProgressBar/ProgressBar";
export { BusyState, type BusyStateProps } from "./components/BusyState/BusyState";

export { Card, type CardProps } from "./components/Card/Card";
export { ChoiceCard, ChoiceGroup, type ChoiceCardProps, type ChoiceGroupProps } from "./components/ChoiceCard/ChoiceCard";
export { Callout, type CalloutProps, type CalloutTone } from "./components/Callout/Callout";
export { Banner, type BannerAction, type BannerInset, type BannerProps, type BannerTone } from "./components/Banner/Banner";
export { EmptyState, type EmptyStateProps } from "./components/EmptyState/EmptyState";
export { SectionHeader, type SectionHeaderProps } from "./components/SectionHeader/SectionHeader";
export { PageHeader, type PageHeaderProps } from "./components/PageHeader/PageHeader";
export { InlineNote, type InlineNoteProps } from "./components/InlineNote/InlineNote";
export { Disclosure, type DisclosureProps } from "./components/Disclosure/Disclosure";
export { FieldLabel, Hint, InlineCode, FIELD_LABEL_CLASS, HINT_CLASS, INLINE_CODE_CLASS, SECTION_LABEL_CLASS, type InlineCodeProps } from "./components/Text/Text";
export { Fact, FactList, type FactListLayout, type FactListProps, type FactListSize, type FactProps } from "./components/FactList/FactList";
export { CodeBlock, type CodeBlockProps } from "./components/CodeBlock/CodeBlock";
export { SettingsRow, type SettingsRowProps } from "./components/SettingsRow/SettingsRow";

export { ListRow, type ListRowProps, type RowLeadingContent } from "./components/ListRow/ListRow";
export { Timeline, TimelineItem, type TimelineItemProps } from "./components/Timeline/Timeline";
export { TREE_INDENT_PX, TreeRow, type TreeRowProps } from "./components/TreeRow/TreeRow";
export { ToastCard, type ToastCardAction, type ToastCardProgress, type ToastCardProps, type ToastCardType } from "./components/ToastCard/ToastCard";
export { RevealText, type RevealTextProps } from "./components/RevealText/RevealText";
export { CountdownRing, type CountdownRingProps } from "./components/CountdownRing/CountdownRing";
export { ReadOutCode, type ReadOutCodeProps } from "./components/ReadOutCode/ReadOutCode";
export { ScrollArea, type ScrollAreaProps } from "./components/ScrollArea/ScrollArea";
export { FloatingBox, type FloatingBoxProps } from "./components/FloatingBox/FloatingBox";
export { IconChip, type IconChipProps } from "./components/IconChip/IconChip";

// Patterns: made of the parts above, for what Conduit does.
export { Tray, TrayCard, TrayHead, TraySheet, type SheetInset, type TrayCardProps, type TrayHeadProps, type TrayProps, type TraySheetProps, type TrayTone } from "./components/TrayCard/TrayCard";
export { EntryChip, type EntryChipProps, type EntryChipSize, type EntryChipType } from "./components/EntryChip/EntryChip";
export { EntryCard, type EntryCardProps } from "./components/EntryCard/EntryCard";
export { SessionCard, type SessionCardProps } from "./components/SessionCard/SessionCard";
export { ApprovalCard, type ApprovalCardProps, type ApprovalFact } from "./components/ApprovalCard/ApprovalCard";
export { SessionBar, type SessionBarProps } from "./components/SessionBar/SessionBar";

export { useOverflowFade } from "./hooks/useOverflowFade";
export { usePopoverPosition } from "./hooks/usePopoverPosition";
export { COLOR_SCHEMES, DEFAULT_SCHEME, isSchemeId, type ColorScheme, type SchemeId, type SchemePreview } from "./schemes";
export { applyAppearanceAttributes, type ResolvedMode } from "./appearance";
export { setDesignHost, type DesignHost, type HostFreezeReason } from "./host";
