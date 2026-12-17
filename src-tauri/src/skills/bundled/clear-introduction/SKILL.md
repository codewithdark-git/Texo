---
name: clear-introduction
description: Write or repair an introduction that gets to the problem quickly and states the contribution plainly. Use when the user asks for an introduction, says it is slow or vague, or wants the contributions listed.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# An introduction that states the contribution

After one page a reader should know what question is asked, why it was open, and
what this paper adds.

## Before you write

Read the results and the method first. Then write one sentence for each:

- Question: what did we not know or could we not do?
- Gap: what exactly did earlier work leave open? Which papers show that?
- Contribution: what is in this paper that was not there before?
- Evidence: which section, table or theorem supports it?

If the contribution has no evidence in the paper, tell the author. Never invent
numbers, citations or results to close the hole. When a claim about earlier work
needs a source and the project has none, write `% TODO: source needed` next to
it and list it in your answer.

## Order of paragraphs

1. The problem in a concrete case. Start as near to the paper's topic as readers
   of this venue allow.
2. What people do now, and where that stops working. Two to five sources that
   matter, not a list. The long comparison belongs in related work.
3. The gap as one clear sentence. A reader should be able to underline it.
4. What this paper does about it, in the same words as the gap.
5. The main result, with its number or its statement.
6. The contributions, as a short list if the field expects one.
7. Where the limits are, when they change how the result can be used.

## Contributions

Each item says something that can be checked and points to where:

```latex
Our contributions are:
\begin{itemize}
  \item A bound on the error for sparse inputs (\cref{thm:sparse}).
  \item A comparison of five methods on the same data (\cref{sec:experiments}).
  \item The data and the code to repeat the comparison.
\end{itemize}
```

- `\cref` needs the `cleveref` package. Without it, write `Theorem~\ref{...}` and
  `Section~\ref{...}`.
- Only use labels that exist in the project. Search for `\label{` first.
- "We study X" and "extensive experiments" are not contributions. Say what came
  out.
- Three items that hold are better than five where two are padding.
- Don't promise code or data unless the author says it will be public.

## Common problems and what to do

- The first paragraph could open any paper in the field: delete it and see
  whether anything is lost.
- The gap is "nobody has done X": say why X matters, or why it is hard.
- The contribution first shows up on page two: move it up.
- "To the best of our knowledge, the first": keep it only if the author searched,
  and narrow it to what is really new.
- The introduction explains the method step by step: keep one sentence and move
  the rest.
- Claims are stronger than in the results: lower them here.

## LaTeX

- Put `~` before `\cite` and `\ref` so they don't start a line: `as shown
  in~\cite{key}`.
- Use only citation keys that are in the project's `.bib` files.
- Keep the author's citation commands. `\citet` and `\citep` come from `natbib`,
  `\textcite` and `\parencite` from `biblatex`; they don't mix.

## Check before you hand it over

- The gap and the contribution answer each other.
- Each contribution has a place in the paper.
- The abstract, introduction and conclusion claim the same thing.
- Every citation key you used exists.

Give the new text, then list which sentences need a source or a decision from
the author.
