---
name: check-proofs
description: Check theorems, lemmas and proofs for gaps, unused or missing assumptions and wrong references, and improve how they are written. Use when a paper has proofs or the user asks whether an argument holds.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Checking theorems and proofs

Read as a careful referee: believe nothing that isn't shown, and say exactly
where the argument stops.

## Be honest about what you can check

- You can make mistakes in mathematics. Give the reason for every problem so the
  author can judge it.
- Say "I could not follow this step" when that is the case. It isn't the same as
  "this step is wrong".
- Never invent a lemma, numbers, citations or results to close a gap. If a known
  theorem would help, name it and ask the author to confirm that it applies.
- Don't change a statement to make the proof work. Report the mismatch.

## The statement

1. Are all objects defined before the statement, with their spaces and ranges?
2. Is the order of "for all" and "there exists" clear? "There is a constant C
   such that for all n" isn't "for all n there is a C".
3. What may the constants depend on?
4. Are edge cases covered: zero, empty set, n = 1, equality?
5. Is it "if" or "if and only if"? Does the proof show both directions?
6. Does the statement in the introduction say the same as the theorem?

## The proof

Go line by line. For each step write down which fact makes it true: a
definition, an assumption, an earlier result or a calculation.

Look for:

- an assumption that is never used. Either it isn't needed or a step is missing.
- a property that is used but never assumed: continuity, independence,
  boundedness, compactness, finite moments, invertibility.
- dividing by something that can be zero, or multiplying an inequality by
  something that can be negative
- exchanging a limit, sum, integral, derivative or expectation without a reason
- a maximum that may not be reached, so it has to be a supremum
- "without loss of generality" where generality is lost
- induction: the base case, and whether the step uses what was assumed
- a circle: lemma A uses B and B uses A. Draw the graph of which result uses
  which.
- a constant that changes from line to line without a note
- results cited from other work: do their conditions hold here?
- "clearly", "obviously" and "it is easy to see". Try it. If it takes more than
  two lines, the proof should have them.

Then test the statement on the simplest example you can work out by hand, and on
an extreme one. A counterexample settles more than a long discussion.

## Writing

- Say the plan first when a proof is longer than half a page.
- One idea per paragraph. Begin with what is shown next.
- Give the reason with the step: "by \cref{lem:bound}", "since \(f\) is convex".
- Full sentences, also around formulas, with punctuation.
- Number only the equations you refer to.

## LaTeX

```latex
\begin{lemma}\label{lem:bound}
  Let \(f\) be convex and \(L\)-Lipschitz. Then ...
\end{lemma}
\begin{proof}
  ...
\end{proof}
```

- `proof` comes from `amsthm` and ends with a box. If the last line is a display,
  put `\qedhere` in it. Don't add a box by hand.
- `\begin{proof}[Proof of \cref{thm:main}]` when it doesn't follow its theorem.
- Some classes (`llncs`, `acmart` and others) define `theorem` or `proof`
  themselves. Don't define them again.
- Use `align` from `amsmath` for several lines, not `eqnarray`.
- Use `\label` and `\ref` for every result, never a typed number.

## Report

For each problem: the place (file and line), how serious it is, the step, why it
fails or is unclear, and what could repair it. Use three levels:

1. breaks the result
2. a gap that can probably be filled
3. presentation

Say which proofs you checked completely and which you didn't. If you find no
problem, say "I found no problem", not "the proof is correct".
