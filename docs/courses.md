# Courses (#122)

Students add, recolor and delete the courses that group their notebook
sessions and to-dos. The course list lives under **My courses** in the sidebar
(`src/app.tsx`) and is saved with the rest of the notebook in `localStorage`
(`catch-notebook-v1`).

## Behavior

- **Add course** (the + beside **My courses**) asks for a name of up to 60
  characters and a color. Names are compared without case, so a duplicate is
  rejected, and so is **All courses**, which is the filter's "no filter"
  value. The color defaults to one no other course uses yet.
- **Change color for _course_** (the course's dot) opens eight swatches.
  Sessions keep their own copy of the color, so they're recolored with the
  course.
- **Delete _course_** asks first and says how many sessions and to-dos go with
  it. The last course can't be deleted.
- A notebook saved before courses were editable has no course list. It gets
  the default courses plus any course its sessions or to-dos still use.

## Narrow windows

The app allows windows down to 720 px wide (`minWidth` in `src/main.ts`).
Below Tailwind's `lg` breakpoint (1024 px) the sidebar becomes a bar across the
top. **My courses** shows at every width: below `lg` the courses wrap as a row
in that bar, and from `lg` up they're a vertical list. Before the review fix,
the section was `hidden lg:block`, so Add, Delete and Change color all
disappeared between 720 and 1023 px.

Each Delete button is faded out until its row is hovered or the button has
keyboard focus (`focus-visible`), so it can be reached with Tab at any width.

## Verification

Run `npm test`, `npm run typecheck`, `npx oxlint` and
`npx oxfmt --check src/app.tsx src/app.test.tsx docs/courses.md`.

`src/app.test.tsx` covers adding, recoloring and deleting courses, rejected
names, keeping at least one course, rebuilding an older notebook's list, and
that no course control sits inside a `hidden` element. jsdom doesn't apply
breakpoints, so that last test checks classes, not layout.

Checked on November 18, 2026, on macOS in the running Electron app (`npm start`,
empty user-data directory) at 900 px and 720 px wide, using Chromium viewport
emulation:

- Add course, Change color and Delete are visible and inside the viewport.
- The color picker, the delete confirmation and the Add course dialog open,
  and close without changes.
- Tab reaches Add course, each color button, each course and each Delete
  button. A focused Delete button is fully visible with a focus ring.
- 417 tests pass; TypeScript and oxlint pass.
