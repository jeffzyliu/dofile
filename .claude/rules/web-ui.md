---
paths:
  - "web/src/**/*.tsx"
  - "web/src/app/ui/**"
---

# Components and hooks (web/)

## Shared UI pieces

Shared components and hooks are a small library: a consumer learns one contract.

- **A component that draws its own element owns it.** It takes no element. One that exposes its root takes the standard
  `ref` prop.
- **A hook that acts on an element takes a function that finds it,** never a ref or an element, and calls it when the
  element is used (a layout effect, an event handler), never while rendering.
- **A hook returns the ref to attach.** A consumer makes a ref only for its own use.
- **A function called at event time with the element in hand takes the element.**
- **Options are one object after what is acted on,** never a list of positional flags or a boolean positional parameter.
