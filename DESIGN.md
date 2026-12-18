---
name: "SyncDesk — Dark Terminal & Cobalt"
description: "Dark institutional trade-copier design system with obsidian surfaces, cobalt follower toggles, gold master crown indicators, and crimson emergency flatten controls."
---

## Overview

SyncDesk is built for funded futures traders managing multiple prop firm accounts through Tradovate from a single dark browser cockpit. Because execution happens in TradingView, this interface strips away order tickets and chart noise to focus on what matters: account connection health, master/follower role assignment, contract ratio and cross-symbol mapping, and instant risk protection.

The design movement is **Dark Institutional Terminal**: deep obsidian surfaces (`#0E0F12` / `#16181D`), crisp `1px` hairline borders (`#262932`), and strict semantic color discipline where cobalt blue (`#2563EB`) marks active follower toggles and primary CTAs, gold (`#FACC15`) identifies the Master Lead account, emerald (`#4ADE80`) signals live fills and positive P&L, and crimson (`#DC2626`) is reserved for Flatten All and negative figures.

## Colors

The default theme polarity is **dark mode**, pairing deep obsidian surfaces (`#0E0F12`) and slate containers (`#16181D`, `#1E2028`) with a cobalt blue primary (`#2563EB`).

- **Primary (`#2563EB`):** Used for primary CTAs (`+ Contract`, `PNL Card`, `+ Add connection`) and active Follower toggle switches.
- **Master Gold (`#FACC15`):** Reserved exclusively for the Master/Lead account crown icon.
- **Success (`#047857` / `#14532D`):** Reserved for live Tradovate connections, `Filled` order badges, and positive P&L.
- **Warning (`#B45309`):** Reserved for accounts approaching daily loss thresholds.
- **Danger (`#DC2626`):** Reserved exclusively for the emergency `Flatten All` button and negative P&L figures.

```yaml
colors:
  master-gold: "#FACC15"
  success: "#047857"
  on-success: "#FFFFFF"
  success-container: "#14532D"
  on-success-container: "#BBF7D0"
  warning: "#B45309"
  on-warning: "#FFFFFF"
  warning-container: "#FEF3C7"
  on-warning-container: "#92400E"
  danger: "#DC2626"
  on-danger: "#FFFFFF"
  danger-container: "#FEE2E2"
  on-danger-container: "#991B1B"
  light:
    primary: "#2563EB"
    on-primary: "#FFFFFF"
    primary-container: "#1D4ED8"
    on-primary-container: "#FFFFFF"
    secondary: "#52525B"
    on-secondary: "#FFFFFF"
    secondary-container: "#E4E4E7"
    on-secondary-container: "#27272A"
    tertiary: "#047857"
    on-tertiary: "#FFFFFF"
    tertiary-container: "#D1FAE5"
    on-tertiary-container: "#065F46"
    error: "#BA1A1A"
    on-error: "#FFFFFF"
    error-container: "#FFDAD6"
    on-error-container: "#93000A"
    background: "#FAFAFA"
    on-background: "#18181B"
    surface: "#FAFAFA"
    surface-dim: "#E4E4E7"
    surface-bright: "#FFFFFF"
    surface-container-lowest: "#FFFFFF"
    surface-container-low: "#F4F4F5"
    surface-container: "#ECECEE"
    surface-container-high: "#E4E4E7"
    surface-container-highest: "#D4D4D8"
    on-surface: "#18181B"
    surface-variant: "#E4E4E7"
    on-surface-variant: "#52525B"
    outline: "#71717A"
    outline-variant: "#E4E4E7"
    inverse-surface: "#18181B"
    inverse-on-surface: "#FAFAFA"
    inverse-primary: "#D4D4D8"
  dark:
    primary: "#2563EB"
    on-primary: "#FFFFFF"
    primary-container: "#1D4ED8"
    on-primary-container: "#FFFFFF"
    secondary: "#A1A1AA"
    on-secondary: "#0E0F12"
    secondary-container: "#1E2028"
    on-secondary-container: "#F4F4F5"
    tertiary: "#4ADE80"
    on-tertiary: "#0E0F12"
    tertiary-container: "#14532D"
    on-tertiary-container: "#BBF7D0"
    error: "#F87171"
    on-error: "#0E0F12"
    error-container: "#7F1D1D"
    on-error-container: "#FEE2E2"
    background: "#0E0F12"
    on-background: "#F4F4F5"
    surface: "#0E0F12"
    surface-dim: "#0E0F12"
    surface-bright: "#1E2028"
    surface-container-lowest: "#121317"
    surface-container-low: "#16181D"
    surface-container: "#1E2028"
    surface-container-high: "#262932"
    surface-container-highest: "#323642"
    on-surface: "#F4F4F5"
    surface-variant: "#1E2028"
    on-surface-variant: "#A1A1AA"
    outline: "#787880"
    outline-variant: "#262932"
    inverse-surface: "#F4F4F5"
    inverse-on-surface: "#0E0F12"
    inverse-primary: "#1D4ED8"
```

## Typography

A three-font technical pairing: **Public Sans** for crisp, authoritative headlines and section headers, **Manrope** for UI labels and table copy, and **Geist Mono** for all account IDs, contract multipliers, latency metrics, and tabular P&L figures. All numeric columns must use `tabular-nums`.

```yaml
typography:
  display-md:
    fontFamily: "Public Sans"
    fontSize: 36px
    fontWeight: 700
    lineHeight: 42px
    letterSpacing: -0.75px
  display-md-mobile:
    fontFamily: "Public Sans"
    fontSize: 28px
    fontWeight: 700
    lineHeight: 34px
    letterSpacing: -0.5px
  headline-lg:
    fontFamily: "Public Sans"
    fontSize: 24px
    fontWeight: 600
    lineHeight: 30px
    letterSpacing: -0.4px
  headline-md:
    fontFamily: "Public Sans"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.25px
  title-md:
    fontFamily: "Manrope"
    fontSize: 15px
    fontWeight: 600
    lineHeight: 22px
    letterSpacing: -0.1px
  body-md:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
    letterSpacing: 0px
  body-sm:
    fontFamily: "Manrope"
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
    letterSpacing: 0px
  label-lg:
    fontFamily: "Manrope"
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
    letterSpacing: 0px
  label-md:
    fontFamily: "Manrope"
    fontSize: 12px
    fontWeight: 600
    lineHeight: 16px
    letterSpacing: 0.2px
  label-sm:
    fontFamily: "Manrope"
    fontSize: 11px
    fontWeight: 600
    lineHeight: 14px
    letterSpacing: 0.3px
  mono-lg:
    fontFamily: "Geist Mono"
    fontSize: 18px
    fontWeight: 600
    lineHeight: 24px
    letterSpacing: -0.2px
  mono-md:
    fontFamily: "Geist Mono"
    fontSize: 13px
    fontWeight: 500
    lineHeight: 18px
    letterSpacing: 0px
  mono-sm:
    fontFamily: "Geist Mono"
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
    letterSpacing: 0px
```

## Layout & Spacing

A desktop-first **Fixed-Max-Width Grid** (`1440px` max container) with a sticky top utility header (`56px` height) and a split two-column workspace below: a `340px` left rail for the Master Account spotlight and Tradovate Prop Firm Connections, and a fluid right column for the Follower Sync & Contract Mapping matrix and Daily Risk Rail. Built on a strict `4px` / `8px` spacing rhythm.

```yaml
spacing:
  gutter-xs: 4px
  gutter-sm: 8px
  gutter-md: 16px
  gutter-lg: 24px
  gutter-xl: 32px
  page-margin: 24px
```

## Elevation & Depth

Zero drop shadows. Hierarchy is achieved strictly through **tonal surface contrast** (`#FAFAFA` canvas vs `#FFFFFF` cards vs `#F4F4F5` inset wells) and **crisp `1px` hairline borders** (`outline-variant: #E4E4E7`). Active Master cards and selected rows use a `1px` `#18181B` border rather than thick accent bars or shadows.

## Shapes

Controlled, technical geometry: `8px` radius on cards and panels, `6px` on buttons, inputs, and dropdowns, and `9999px` pills reserved exclusively for toggle switches and live status indicators.

```yaml
rounded:
  sm: 4px
  DEFAULT: 6px
  md: 8px
  lg: 12px
  full: 9999px
```

## Motion & Micro-interaction

Fast, mechanical transitions that match a live trading terminal. Toggle switches and button hover states snap in `100ms` with `ease-out`; expandable row drawers open in `180ms`. Nothing bounces, loops, or pulses decoratively.

```yaml
motion:
  state-change:
    duration: 100ms
    delay: 0ms
    timingFunction: ease-out
  drawer-expand:
    duration: 180ms
    delay: 0ms
    timingFunction: cubic-bezier(0.2, 0, 0, 1)
```

## Voice & Content Strategy

- **Tone of voice:** Direct, operational, and calm. No marketing fluff.
- **Terminology:** Use "Master Account" (never "Source"), "Follower" (never "Slave"), "Connection" for a Tradovate login, and "Contract Mapping" for ratio/symbol rules.
- **Button labels:** Action-oriented verbs (`Connect Tradovate`, `Flatten All`, `Set as Master`, `Pause Sync`).
- **Numbers:** Always `tabular-nums` with explicit sign and currency (`+$1,420.00`, `-$350.00`), contract ratios as `1.0x`, `2.0x`, or `Fixed 2`, and latency in `ms` (`14ms`).

## Components

Shared React UI primitives live in `client/components/ui/` and formatting utilities in `client/utils/`:

- **`Button`** (`client/components/ui/Button.tsx`) — variants `primary | secondary | danger | ghost`, sizes `xs | sm | md`, built-in disabled/focus states.
- **`ConfirmDialog`** (`client/components/ui/ConfirmDialog.tsx`) — accessible native `<dialog>` confirmation modal with `danger | primary | gold | profit` confirm tones, `Escape`/`onClose` cleanup, and `Cancel` auto-focus.
- **`AlertBanner`** (`client/components/ui/AlertBanner.tsx`) — accessible `role="alert"` error banner with optional recovery action button.
- **`ResizableBottomPane`** (`client/components/ui/ResizableBottomPane.tsx`) — bottom-docked split pane with `role="separator"` pointer-drag resizing and `Minimize / Expand` toggle (used by Cockpit Execution Feed and Connections Sync Log).
- **`fmtUsd`** (`client/utils/format.ts`) — tabular-friendly USD currency formatting with `showPlus` and `mask` options.
