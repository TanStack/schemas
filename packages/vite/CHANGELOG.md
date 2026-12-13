# @modelschemas/vite

## 0.2.8

### Patch Changes

- @modelschemas/codegen@0.2.8

## 0.2.7

### Patch Changes

- f5236af: Point `repository` and `bugs` at `TanStack/schemas`, the repo's new name. npm provenance checks `repository.url` against the publishing repo.
- Updated dependencies [f5236af]
  - @modelschemas/codegen@0.2.7

## 0.2.6

### Patch Changes

- @modelschemas/codegen@0.2.6

## 0.2.5

### Patch Changes

- @modelschemas/codegen@0.2.5

## 0.2.4

### Patch Changes

- @modelschemas/codegen@0.2.4

## 0.2.3

### Patch Changes

- @modelschemas/codegen@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [1780348]
  - @modelschemas/codegen@0.2.2

## 0.2.1

### Patch Changes

- 589f284: Publish built JavaScript. Each package ships `dist/*.js` and `dist/*.d.ts`.
  `exports` and `main` point at `dist/`, and the CLI bin is the built file
  with a Node shebang. Plain Node can import the libraries and run
  `modelschemas --help` with no TypeScript loader.
- 589f284: **Breaking:** `rateCardSchema` moved from the `@modelschemas/rate-card`
  root to `@modelschemas/rate-card/schema`. The root no longer needs `zod`;
  install it only to import `./schema`.

  **Breaking:** the CLI, codegen, and vite declare `engines.node >= 22.18.0`.
  The CLI needs `import.meta.main`; on Node 20 it exited without running.

  client, codegen, and vite are `sideEffects: false`, and every package
  exports `./package.json`.

- Updated dependencies [589f284]
- Updated dependencies [589f284]
  - @modelschemas/codegen@0.2.1
