---
name: consistent-notation
description: Check that each symbol, abbreviation and term means one thing in the whole paper and is defined before it is used. Use for papers with much mathematics, several authors, or chapters written at different times.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Consistent notation

One symbol, one meaning. One thing, one name. Defined before it is used.

## Make a list first

Read every `.tex` file in the order it is included, starting at the main
document. Build a table:

| Symbol or term | Meaning | Defined at | Also used as |
| --- | --- | --- | --- |

Include:

- letters, with their fonts: `x`, `\mathbf{x}`, `\mathcal{X}` and `X` are four
  symbols
- subscripts and superscripts: is `x_i` an entry, a sample or a step?
- operators, sets and norms
- abbreviations
- names for the parts of the work: method, data set, group

Look at the preamble and any macro file for `\newcommand` and
`\DeclareMathOperator`. Two macros can print the same thing, and one macro can
be unused.

## What to look for

1. Used before it is defined, or never defined.
2. One symbol for two things. Frequent ones: `n` for sample size and an index,
   `\lambda` for a weight and an eigenvalue, `T` for transpose and time,
   `\epsilon` for noise and a small constant.
3. Two symbols for one thing, often between the method and the appendix.
4. Fonts that change: vectors in bold in one section and plain in the next.
5. `\epsilon` mixed with `\varepsilon`, or `\phi` with `\varphi`, without meaning.
6. An index that starts at 0 here and at 1 there.
7. Two words for one thing: "users" and "participants", "model" and "network".
8. Abbreviations spelled out twice, or never.
9. Sizes that don't fit: for `y = Ax`, the columns of `A` and the length of `x`.

Report what you find before you change it. Where two meanings are possible, ask.
Never invent a definition, numbers, citations or results to fill a gap.

## Change safely

- Change one symbol at a time, in all files, including figures' captions,
  tables, algorithms and the appendix.
- Don't replace a single letter everywhere by search. `n` is also in words, in
  `\nabla` and in labels. Look at each place.
- Keep the symbol that is used most, or that the field expects.
- Labels, file names and citation keys stay as they are.
- Symbols inside pictures can't be changed here. List them for the author.

## Macros

For a symbol that comes back often, one definition keeps it consistent:

```latex
\newcommand{\vect}[1]{\mathbf{#1}}
\newcommand{\norm}[1]{\left\lVert #1 \right\rVert}
\DeclareMathOperator*{\argmin}{arg\,min}
```

- `\DeclareMathOperator` and `\norm` with `\lVert` need `amsmath`.
- `\newcommand` stops with an error if the name is taken. Check first, and don't
  use `\renewcommand` on a command LaTeX already has, such as `\vec`.
- Greek letters don't turn bold with `\mathbf`. Use `\bm` from the `bm` package
  or `\boldsymbol` from `amsmath`.
- Words in formulas go in `\text{...}` or `\mathrm{...}`: `x_{\text{max}}`, not
  `x_{max}`.
- Some publishers want few macros of your own. Ask before adding many.

## Definitions in the text

- Define a symbol in the sentence where it first appears: "Let \(n\) be the
  number of participants."
- After an equation, explain every new symbol: "where \(w_i\) is the weight of
  item \(i\)."
- If there are more than about fifteen symbols, suggest a table of notation.
- Don't begin a sentence with a symbol.

## Check before you hand it over

- The paper still compiles and the number of undefined references is the same.
- Each row in your table has one meaning and one place of definition.

Give the table of symbols, the changes you made and the questions that are left.
