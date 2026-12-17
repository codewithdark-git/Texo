---
name: thesis-chapter-check
description: Check one thesis chapter for its role in the whole, its structure, loose ends and LaTeX problems before it goes to a supervisor. Use when the user is writing a thesis or dissertation and wants feedback on a chapter.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Thesis chapter check

A chapter has to work alone for the examiner who opens the thesis there, and as
part of one argument. Check both.

## Read in this order

1. The table of contents and the introduction of the thesis: what are the
   research questions?
2. The chapter itself, completely.
3. The last page of the chapter before and the first page of the one after.
4. The conclusion of the thesis, if there is one.

Report problems. Only rewrite when the user asks. Never invent numbers,
citations or results to fill a hole. Say that there is a hole.

## The chapter in the thesis

- Which research question does it serve? Could a reader say so after its first
  page?
- Does it say what it takes from earlier chapters, with references?
- Does its end say what was found and what the next chapter does with it?
- Is anything explained twice in the thesis? Keep the first and point to it.
- Is something used here that is only explained later?
- Was the chapter a paper before? Then look for "in this paper", a second full
  introduction, repeated related work, and other names for the same things.
- For joint work: does it say what the candidate did? Many universities require
  that. The user knows the rule.

## Structure

- Read only the headings. Do they tell the story?
- Read only the first sentence of each paragraph. Does the argument hold?
- A section with a single subsection doesn't need it.
- No heading directly followed by another heading: one or two sentences go
  between.
- Sections of very different length: is the short one needed? Is the long one
  two?

## Evidence

- Each claim has a source, a result or an argument.
- Methods are complete enough to repeat. A thesis has room, so "for lack of
  space" isn't a reason.
- Negative results and dead ends are there if they explain a decision.
- Limits are named where they matter.
- Every figure and table is mentioned, explained and readable when printed.

## Loose ends

Search the source for:

- `TODO`, `FIXME`, `XXX`, `??`, `\todo`, and notes in comments
- "as mentioned above", "see below": replace with `\ref` or `\cref`
- citations that print as `[?]` and references that print as `??`
- placeholder text, and captions such as "Figure caption"
- abbreviations missing from the list, if the thesis has one

## LaTeX for long documents

- The main file uses `\include{chapters/name}` for chapters. `\includeonly{...}`
  then compiles one chapter with the right numbers. `\include` starts a new page
  and can't be used inside another included file. Use `\input` there.
- Labels should be unique in the whole thesis. A prefix per chapter helps:
  `fig:survey-response`. The log says "multiply defined" when they aren't.
- For a long heading: `\chapter[Short title]{The long title}`. The short form goes
  into the contents and the page header.
- Math or commands in headings can upset the PDF bookmarks. With `hyperref`, use
  `\texorpdfstring{\(\alpha\)}{alpha}`.
- Load `hyperref` near the end of the preamble and `cleveref` after it.
- Follow the university's template for margins, spacing and front matter. Don't
  change it.

## Report

1. Two or three sentences: what the chapter argues, as you understood it. If that
   isn't what the author meant, that is the first problem.
2. What works and should stay.
3. The three most important changes, with reasons.
4. Smaller points with file and line.
5. Questions for the author or the supervisor.

Put the big points first. A student with a deadline should be able to stop after
number three.
