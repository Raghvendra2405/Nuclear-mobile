/// <reference types="nativewind/types" />

// nativewind/types only augments RN component props with `className`; it
// doesn't declare `*.css` as an importable module. TS 6's stricter
// side-effect-import check (TS2882) surfaces that gap, which older TS
// versions didn't catch. Metro/the bundler handles the actual `.css` import
// via its own transform regardless — this just satisfies the type-checker.
declare module '*.css';
