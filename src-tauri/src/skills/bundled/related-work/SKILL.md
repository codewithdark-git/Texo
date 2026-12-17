---
name: related-work
description: Write or rework a related work section that compares approaches instead of listing papers. Use when the user asks for related work, a literature section, or how the paper differs from others.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Related work that compares

The section answers one question: given what exists, why is this paper needed?
A list of summaries doesn't answer it.

## Sources first

- Use the project's `.bib` files and the user's paper library before searching
  anywhere else.
- Only describe what you have read. From an abstract you can report what the
  authors say they did, not how well it works.
- Never invent citations, numbers or results. If you can't find a paper, don't
  describe it from memory. Say what you were looking for.
- Check that each entry is the paper you mean: title, authors, year. A key such
  as `smith2020` can belong to a different paper than you expect.
- Prefer the published version to the preprint when both exist, and tell the
  author about entries that are missing a venue.

## Group by idea

1. List the papers with one phrase each: what problem, what approach, what
   limit that matters here.
2. Group them by approach or by question. Not by year, and not one paragraph
   per paper.
3. Order the groups so the nearest work comes last, right before the difference.

## One paragraph per group

1. First sentence: what the group has in common.
2. Middle: how the papers differ from each other in ways that matter for this
   paper. One sentence can cover several: "Two lines of work relax this
   assumption~\citep{a,b}."
3. Last sentence: what stays open, or how this paper relates to the group.

Weak: "A et al. propose X. B et al. propose Y. C et al. propose Z."

Better: "These methods need labels for every item. X reduces the number by
sampling~\citep{a}, Y replaces them with rules~\citep{b}. Both still need an
expert for each new topic, which is the cost we remove."

## Be fair

- State what earlier work does well before what it leaves open.
- "Fails", "ignores" and "naive" are rarely right. Say what it was not built for.
- Compare on the same ground. A number from another paper on other data can't be
  set against ours without saying so.
- Name the closest work clearly, even if it makes the paper look smaller.
  Reviewers know it.
- The authors' own earlier papers count as related work. For an anonymous
  submission, cite them in the third person.

## Closest work

Give the nearest one to three papers a sentence each on:

- what is the same
- what is different
- why the difference matters, with a pointer to the evidence

A small table can help when there are more than three. Only fill in cells you
have checked. Leave a visible gap rather than a guess.

## LaTeX

- With `natbib`: `\citet{key}` when the authors are part of the sentence ("Smith
  and Jones (2020) show"), `\citep{key}` when they aren't. With `biblatex`:
  `\textcite` and `\parencite`. Keep whichever the paper uses.
- Several keys go in one command: `\citep{a,b,c}`.
- Put `~` before a citation in brackets so it stays on the same line.
- Don't start a sentence with a bare number such as "[12] shows".

## Check before you hand it over

- Delete each sentence in turn. If the argument doesn't change, leave it out.
- Every paragraph ends with its link to this paper.
- Every key exists in the bibliography, and the entry is the right paper.
- The differences named here are the ones the introduction names.

List the papers you only know from an abstract and the ones you couldn't find,
so the author can read them.
