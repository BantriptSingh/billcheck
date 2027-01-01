# Example Invoices (Not Part of the App)

This folder holds reference sample invoice JSON fixtures for documentation and manual QA only.

- Nothing in `/examples` is ever imported by the app.
- The build script (`scripts/check-build.ts`) fails the build if anything from `/examples` or `/tests` ends up inside `/dist`.
- Use these shapes when preparing test uploads or inspecting the BillCheck verification engine.
