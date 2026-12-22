// Pomade — T-390: the kit's own code for text anchors, which its script runs in the page. The kit's entry
// `pomade-kit/page-comments` does not export it, so it is taken from the built file; an anchor made or
// looked for by any other code would not be the script's.

export { findText, PAGE_EDGE, PageText, textAnchor } from '../../../../node_modules/pomade-kit/dist/page-comments/anchor.js'
