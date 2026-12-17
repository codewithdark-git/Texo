---
name: rebuttal-tone
description: Write or revise answers to reviewers that are calm, complete and easy to check. Use for rebuttals, response letters, revision letters, or when a draft sounds defensive.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Answering reviewers

The editor wants to see two things quickly: was each point answered, and where is
the change? Reviewers are more willing to agree when they can check it easily.

## Before you write

1. Split the reviews into single points and number them R1.1, R1.2, R2.1 and so
   on. Keep the reviewers' words.
2. Put each point in one group:
   - a mistake in the paper
   - something unclear, so the reviewer misread it
   - a request for more work
   - a difference of opinion
3. For each, find out from the author what was or will be done. Never invent
   numbers, citations or results, and don't say that a change or an experiment
   was made unless it is in the paper or the author confirms it.
4. Read the venue's rules: length, format, whether new results are allowed,
   whether names must be hidden.

## Each answer

1. The answer itself in the first sentence: yes, no, done, or a correction.
2. The reason or the evidence, briefly.
3. What changed and where: section, page and line in the new version. Quote the
   new sentence if it is short.

Example:

> R2.3: The sample seems too small to support the claim in Section 5.
>
> We agree that the claim was too broad. Section 5.2 now limits it to adults
> under 40, the group we tested, and the discussion names this as a limit
> (page 9, lines 12 to 18).

## Tone

- Thank the reviewers once, at the start. Not before each answer.
- Write about the paper, not the reviewer: "Section 3 didn't make this clear", not
  "the reviewer misunderstood". If one reader misread it, change the text.
- No "unfortunately", "as we already stated" or "obviously", and no exclamation
  marks.
- When you disagree, say what you agree with first, then give a reason that can be
  checked: data, a source, a definition. Once is enough.
- When you can't do something, say so and say why: "The recordings were deleted
  after the study, as the consent form requires." Offer what is possible.
- Don't promise what may not happen. "We will try" isn't an answer.
- Two reviewers who want opposite things: tell both, and explain the choice to
  the editor.

## Common cases

- Missing citation: read the paper first. Add it if it fits, and say where. If it
  doesn't, say why in one sentence.
- "Not novel": name the closest work and the one difference that matters.
- "Run more experiments": if they were done, give the numbers and their place. If
  not, say what the present data can and can't show.
- "Badly written": give examples of what was changed, not "we proofread the
  paper".
- A mistake: "This was an error. Equation 4 is corrected, and the results in Table
  2 don't change." Only say the last part if it was checked.

## When space is short

Answer the points that decide the outcome first. Group points that several
reviewers share. Answer small corrections together: "We have corrected all typing
errors listed."

## LaTeX

- A response letter is easiest to read when the reviewer's text and the answer
  look different, for instance `quote` for the review and normal text for the
  answer.
- Mark changes in the paper with the venue's method. `latexdiff old.tex new.tex`
  makes a marked copy, which the author runs outside Texo.
- Page and line numbers refer to the new version. `lineno` with `\linenumbers`
  prints line numbers, if the venue allows it.

## Check before you hand it over

- Each numbered point has an answer. Count them.
- Each "we changed" can be found in the paper at the place given.
- Nothing hides the authors' names badly if the review is anonymous: links,
  acknowledgements, "our earlier work".
- Read it as the toughest reviewer. Take out what would annoy them.

List the points where the author still has to decide or supply a fact.
