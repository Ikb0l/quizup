# UI preferences

- Prefer flat rows, open spacing, and subtle dividers. Avoid wrapping every section, statistic, or list item in a card.
- Use intentional colors and background accents for navigation, primary actions, and meaningful status. Keep reading surfaces simple.
- Make clickable elements visibly interactive through appropriate icons, directional cues, and hover, pressed, and keyboard focus states.
- Keep visible copy concise. Put secondary explanations in Rules or expandable details.
- Apply these decisions consistently across related pages without asking the user to specify each detail.

# Pre-deployment review

- Before deployment, use independent `gpt-6-astra` agents with `xhigh` reasoning to review the changes being released.
- Resolve substantiated findings, have the affected fixes reviewed, and run the appropriate verification before deploying. Report any remaining release limitation explicitly.
