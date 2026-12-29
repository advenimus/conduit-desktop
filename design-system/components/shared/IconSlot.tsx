import type { CSSProperties } from "react";
import { Icon, type IconComponent, type SemanticIconName } from "../../icons";

/** A semantic name renders from the active pack; a component (CloseIcon, …) renders as is. */
export type IconSource = SemanticIconName | IconComponent;

interface IconSlotProps {
  icon: IconSource;
  size?: number;
  compact?: boolean;
  className?: string;
  /** For a color a person picked. Every other color is a class. */
  style?: CSSProperties;
  title?: string;
}

export function IconSlot({ icon, size = 16, compact, className, style, title }: IconSlotProps) {
  if (typeof icon === "string") return <Icon name={icon} size={size} compact={compact} className={className} style={style} title={title} />;
  const Component = icon;
  return <Component size={size} compact={compact} className={className} style={style} title={title} />;
}
