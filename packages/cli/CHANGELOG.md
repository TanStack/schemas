# modelschemas

## 0.2.8

### Patch Changes

- Updated dependencies [8a0f1d2]
  - @modelschemas/client@0.2.8
  - @modelschemas/codegen@0.2.8

## 0.2.7

### Patch Changes

- f5236af: Point `repository` and `bugs` at `TanStack/schemas`, the repo's new name. npm provenance checks `repository.url` against the publishing repo.
- Updated dependencies [f5236af]
  - @modelschemas/client@0.2.7
  - @modelschemas/codegen@0.2.7

## 0.2.6

### Patch Changes

- Updated dependencies [2527211]
- Updated dependencies [5b6c34a]
  - @modelschemas/client@0.2.6
  - @modelschemas/codegen@0.2.6

## 0.2.5

### Patch Changes

- Updated dependencies [751d289]
- Updated dependencies [be10dfc]
- Updated dependencies [254279b]
- Updated dependencies [af32bd8]
- Updated dependencies [b950d9d]
- Updated dependencies [16ddb12]
- Updated dependencies [48fd4eb]
- Updated dependencies [69375ee]
- Updated dependencies [044efb3]
- Updated dependencies [d92f37c]
- Updated dependencies [0b49e0a]
- Updated dependencies [a1a8a23]
- Updated dependencies [c9a50a4]
- Updated dependencies [b0869a7]
- Updated dependencies [4a0301c]
- Updated dependencies [13ddb28]
- Updated dependencies [3f2e6ad]
- Updated dependencies [80d7daf]
  - @modelschemas/client@0.2.5
  - @modelschemas/codegen@0.2.5

## 0.2.4

### Patch Changes

- Updated dependencies [f0d8773]
  - @modelschemas/client@0.2.4
  - @modelschemas/codegen@0.2.4

## 0.2.3

### Patch Changes

- Updated dependencies [57f76fc]
- Updated dependencies [64fba2b]
  - @modelschemas/client@0.2.3
  - @modelschemas/codegen@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [efd04aa]
- Updated dependencies [653ed60]
- Updated dependencies [667b1d7]
- Updated dependencies [1780348]
- Updated dependencies [0dbb5aa]
  - @modelschemas/client@0.2.2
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
- Updated dependencies [bcbe8d0]
- Updated dependencies [3153d38]
- Updated dependencies [bb2ae17]
- Updated dependencies [b530d22]
- Updated dependencies [589f284]
- Updated dependencies [7210a10]
  - @modelschemas/client@0.2.1
  - @modelschemas/codegen@0.2.1
