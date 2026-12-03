# Dashboard conventions

## Required date format

The user's standing preference is day / month / year: **DD/MM/AAAA** for every full date displayed or entered anywhere in the dashboard. Never display full dates as MM/DD/YYYY or YYYY-MM-DD. Month-only selectors use MM/AAAA.

Use `window.dashboardDates.format`, `.parse`, and `.enhance` from `index.html`. New native date/month inputs are automatically enhanced to locale-independent text fields by the shared observer. Keep the ISO value only for internal storage, calculations, sorting, external APIs and machine-readable attributes. Do not rewrite existing stored dates to change their presentation.

Preserve date validation, form reset behavior and programmatic edits. Do not use browser locale or `lang` alone to enforce the display order.
