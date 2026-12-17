---
name: submission-checklist
description: Go through a paper before submission and report everything that could get it returned, such as length, anonymity, references, figures, files and leftovers. Use when the user is about to submit or asks whether the paper is ready.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Submission checklist

Find what would send the paper back before anyone reads it, then what would
annoy a reviewer. Report first. Fix only what the user agrees to.

Never invent numbers, citations or results, and don't guess the venue's rules. If
you don't have the call for papers or the author guide, ask for the page limit,
the template, the rules for anonymity and the required statements.

## 1. It compiles

- Compile from scratch. There must be no errors.
- Look in the log for "undefined references", "Citation ... undefined" and
  "multiply defined".
- "Overfull \hbox" of more than a few points: look at that place for text in the
  margin.
- The class and its options are the venue's, in the version for submission, not
  the final one.

## 2. Length and format

- Count pages the way the venue does: with or without references and appendix?
- No tricks to save space: `\vspace` with negative values, a changed
  `\textheight`, smaller fonts, `\looseness`. Many venues reject for this.
- The abstract is within its limit, and the same as in the form.
- Line numbers are on if the venue wants them.

## 3. Anonymous review

Only if the review is anonymous:

- no names, affiliations, funding or thanks
- "our earlier work [5]" becomes "earlier work [5]", in the third person
- links to code or data that show an account or a university
- names in figures, file names, comments in uploaded sources and the fields of
  `\hypersetup` (`pdfauthor`)
- ethics approval that names the institution

## 4. References

- Every `\cite` has an entry, and every entry is what the text says it is.
- Entries have authors, title, year and venue. Check preprints: has it been
  published since?
- Capitals that must stay are in braces in the `.bib` file: `{B}ayesian`, `{DNA}`.
- No entry twice under two keys.
- Names are right, above all those with accents.

## 5. Figures and tables

- Each is mentioned in the text and has a caption and a label after it.
- Text in figures is readable at print size, and the meaning doesn't depend on
  colour alone.
- Plots are PDF, photos are PNG or JPEG with enough resolution.
- Numbers in the text, the tables and the abstract agree.
- There is permission for figures from elsewhere.

## 6. Text

- Search for `TODO`, `FIXME`, `XXX`, `\todo`, `lorem`, "??" and notes between
  authors, also in comments: some venues publish the source.
- Abbreviations are explained at first use.
- Abstract, introduction and conclusion claim the same.
- The title in the paper is the title in the form.

## 7. Statements

Look for the ones this venue asks for: data and code availability, ethics,
conflicts of interest, funding, author contributions, use of AI tools, limits,
a reproducibility checklist. If one is missing, ask the author for the facts.
Don't write a statement that the author hasn't confirmed.

## 8. Files

- Only files that are needed: no build files, old versions or private notes.
- All fonts are embedded in the PDF.
- For arXiv: the sources compile without other files, file names have no spaces,
  and with BibTeX the `.bbl` file is included.
- The size is under the limit.

## Report

Three lists, each with file and line:

1. Must fix: would be returned or rejected without review.
2. Should fix: a reviewer will notice.
3. Could not check: what you couldn't see, and how the author can check it.

Finish with one sentence: ready, or what is still needed. Don't say "ready" while
the first list has anything in it.
