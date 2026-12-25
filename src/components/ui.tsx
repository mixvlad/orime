import { forwardRef, type ButtonHTMLAttributes, type ReactElement, type ReactNode } from "react";
import { Tooltip, type FloatingPosition, type TooltipProps } from "@mantine/core";

/**
 * Orime Design System — Icon & Interactive Primitives
 *
 * Single source of truth for:
 * - Icon optical scale: xs (12), sm (14), md (16), lg (22), xl (26)
 * - Unified outline stroke weight: 1.65 (crisp and quiet at 14-16px)
 * - Instant group-aware tooltips via Mantine Tooltip.Group
 * - Mandatory tooltips on every IconButton (enforced at the type level)
 */
export const ICON_SIZE = {
  xs: 12,
  sm: 14,
  md: 16,
  lg: 22,
  xl: 26,
} as const;

export const ICON_STROKE = 1.65;
export const ICON_STROKE_HEADING = 1.75;
export const ICON_STROKE_CHECK = 2.75;

export interface AppTooltipProps
  extends Omit<TooltipProps, "label" | "children" | "position" | "disabled"> {
  label: ReactNode;
  shortcut?: string;
  position?: FloatingPosition;
  disabled?: boolean;
  children: ReactElement;
}

export const AppTooltip = forwardRef<HTMLDivElement, AppTooltipProps>(
  function AppTooltip(
    {
      label,
      shortcut,
      position = "top",
      disabled = false,
      children,
      ...rest
    },
    ref
  ) {
    const isDisabled = disabled || !label;
    const content = shortcut ? (
      <span className="orime-tooltip-inner">
        <span>{label}</span>
        <kbd className="orime-tooltip-kbd">{shortcut}</kbd>
      </span>
    ) : (
      label
    );

    return (
      <Tooltip
        ref={ref}
        label={content}
        position={position}
        offset={6}
        disabled={isDisabled}
        withArrow={false}
        events={{ hover: true, focus: true, touch: false }}
        transitionProps={{ duration: 110, transition: "fade" }}
        classNames={{ tooltip: "orime-tooltip" }}
        {...rest}
      >
        {children}
      </Tooltip>
    );
  }
);

export interface IconButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "title"> {
  /** Required tooltip text — ensures no icon-only button is ever unlabeled */
  tooltip: string;
  shortcut?: string;
  tooltipPosition?: FloatingPosition;
  size?: "sm" | "md";
  active?: boolean;
  children: ReactNode;
}

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      tooltip,
      shortcut,
      tooltipPosition = "top",
      size = "md",
      active = false,
      className = "",
      type = "button",
      children,
      ...rest
    },
    ref
  ) {
    const classes = [
      "icon-btn",
      size === "sm" ? "icon-btn-sm" : "icon-btn-md",
      active ? "active" : "",
      className,
    ]
      .filter(Boolean)
      .join(" ");

    return (
      <AppTooltip
        label={tooltip}
        shortcut={shortcut}
        position={tooltipPosition}
      >
        <button
          ref={ref}
          type={type}
          className={classes}
          aria-label={rest["aria-label"] ?? tooltip}
          {...rest}
        >
          {children}
        </button>
      </AppTooltip>
    );
  }
);
