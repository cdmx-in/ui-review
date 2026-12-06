# Component mode (shared UI primitives)

`/ui-review components [url]` — audit the shared component library directly
instead of one page at a time. A defect in a shared primitive (a Button
missing `white-space: nowrap`, a Badge that clips past 13 characters) has
blast radius across every page that uses it; the page-by-page workflow only
catches it by luck, once per page.

- If the project has a Storybook or component-showcase route, review that:
  open each story/section and run the standard per-breakpoint detect +
  screenshot loop against it.
- Otherwise, synthesize a temporary kitchen-sink page: one scratch route (or
  a static HTML file the dev server can serve) rendering every variant and
  size of the app's core primitives — buttons, badges, inputs, tags — each
  with both a short label and a realistically long one. Run the standard
  sweep against it, then delete the scratch page.

Report findings per component (`file:line` of the component source), not per
page.
