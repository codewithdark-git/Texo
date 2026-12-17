---
name: clear-abstract
description: Write or tighten the abstract of a paper so a reader knows the problem, what was done, the main result and why it matters. Use when the user asks for an abstract, a shorter abstract, or feedback on one.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Clear abstract

An abstract is read by people deciding whether to read the paper. It has to
stand alone and match what the paper says.

## Before you write

1. Read the whole paper, or at least the introduction, the results and the
   conclusion. An abstract written from the introduction alone promises things
   the results don't show.
2. Write down, with the file and line where you found each:
   - the problem, and who has it
   - what the authors did
   - the one or two main results, with their numbers and units
   - the setting they hold in (data, sample, assumptions)
   - what follows from them
3. If one of these is missing from the paper, ask the author. Don't fill it in.

Never invent numbers, citations or results. Every figure in the abstract must
appear in the paper, with the same value and the same rounding.

## Structure

Four to eight sentences, in this order:

1. The problem, in words someone from a neighbouring field understands.
2. What is missing or hard. One sentence, without blaming earlier work.
3. What this paper does: "We ...", with a concrete verb (measure, prove, build,
   compare). This belongs in the first half of the abstract.
4. How, in one sentence. Only the part needed to believe the result.
5. The main result, with a number and what it is compared with.
6. A limit on the result, if leaving it out would mislead.
7. What a reader can do with it.

Some journals want headings (Background, Methods, Results, Conclusions). Then
put the same facts under those headings and follow the journal's order.

## Sentences

- Put the result where it can be found: "Error falls from 14% to 9% on X", not
  "Significant improvements are observed".
- Cut openings that fit any paper: "In recent years", "plays an important role",
  "has attracted much attention".
- Cut the reading guide: "The paper is organised as follows".
- Keep "novel", "state of the art" and "first" only when the paper shows it.
- Spell out an abbreviation at first use, and only use one if it comes back.
- "Significant" means a statistical test was done. Otherwise say "large" or give
  the number.

## LaTeX

- The text goes in the `abstract` environment, or where the class wants it. Some
  classes use a command such as `\abstract{...}`, and some need the abstract
  before `\maketitle`. Keep what the template has.
- No `\cite`, `\ref` or footnotes: the abstract is copied into databases where
  they don't work. If a source must be named, write its authors and year out.
- Few formulas and no macros of your own. If `\method` is defined in the
  preamble, the submission form needs the plain name instead.
- A percent sign is `\%`.

## Length

Use the limit in the call for papers or the template. Without one, aim for 150
to 250 words. If it is too long, cut the method first, then the background, and
the result last.

## Check before you hand it over

- Each claim can be found in the paper. List the places for the author.
- Someone who reads only the abstract can say what was found.
- The conclusion in the abstract is no stronger than the one in the paper.
- It uses the same names for things as the paper.

Give the new abstract, its word count, and a short list of anything the author
has to confirm.
