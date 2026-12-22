---
name: frontend-design
description: Design and verify ollawright's dark user interface. Use when creating or changing screens, controls, layouts, or styles.
---

# Frontend design

## Visual style

- Build a compact, minimal engineering interface with neutral dark gray backgrounds, restrained borders, and a single accent color for primary actions. Use consistent typography, control sizes, spacing, and corner radii. Make the hierarchy clear and keep text legible with sufficient contrast.
- Apply the dark palette to forms, lists, tables, inputs, dialogs, notifications, and result views. Set `color-scheme: dark` for native controls. Keep the palette independent of system preferences and omit theme controls.
- Share recurring colors, spacing, and other style values through CSS custom properties. Introduce a design system only when concrete interface needs justify it.

## Interaction and verification

- Keep common actions direct and prioritize working space on a typical laptop screen. Limit screens, panels, and settings to the requested task. Avoid decorative elements, excessive spacing, unnecessary animation, marketing content, and redundant text.
- Provide usable editing and reading areas for long prompts and documents. Handle long lines and filenames with wrapping or scrolling inside the affected area.
- Show clear loading, in-progress, success, and error states. Preserve user input on errors and make primary controls reachable and operable by keyboard with visible focus.
- Preserve business behavior during visual work. After significant visual changes, use Playwright to check the rendered interface in a browser at a laptop viewport, including long content and keyboard use where relevant.
