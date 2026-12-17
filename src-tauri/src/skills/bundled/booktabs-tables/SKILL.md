---
name: booktabs-tables
description: Build or clean up LaTeX tables with booktabs so they are easy to read, aligned and not too wide. Use when a table is messy, has many lines, runs off the page, or needs numbers aligned.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Clean tables with booktabs

A table is for looking up and comparing values. Everything that doesn't help
with that can go.

## Rules

- Never invent numbers, citations or results. When you rebuild a table, every
  value stays exactly as it was. Count the rows and columns before and after.
- Don't round, sort or drop rows unless the author asks. Suggest it instead.
- Mark missing values the way the paper does (`--` or `n/a`), and don't turn an
  empty cell into a zero.

## Pattern

In the preamble: `\usepackage{booktabs}`, and `\usepackage{siunitx}` to align
numbers. Check that they aren't loaded already, and ask before adding them to a
template that forbids packages.

```latex
\begin{table}[tb]
  \centering
  \caption{Accuracy and training time. Higher accuracy is better. Best values
    in bold.}
  \label{tab:accuracy}
  \begin{tabular}{l S[table-format=2.1] S[table-format=3.0]}
    \toprule
    {Method} & {Accuracy (\%)} & {Time (min)} \\
    \midrule
    Baseline & 79.5 &  42 \\
    Ours     & 81.2 & 110 \\
    \bottomrule
  \end{tabular}
\end{table}
```

The values above are only an example. Use the author's.

## Lines and space

- `\toprule`, `\midrule` and `\bottomrule` once each. No `\hline`.
- No vertical lines. They break where they meet the rules of `booktabs`.
- For a heading over several columns use `\multicolumn{2}{c}{Heading}` with
  `\cmidrule(lr){2-3}` under it.
- Between groups of rows, `\addlinespace` is often enough. Use one more
  `\midrule` only when the groups are really separate.
- Don't colour every second row to fix a table that is hard to read. Remove
  columns first.

## Columns

- Text to the left (`l`), numbers aligned at the decimal point (`S`). Centre only
  short marks.
- In an `S` column, put text in braces: `{Method}`. `table-format=2.1` means two
  digits before and one after the point. For signs use `table-format=-2.1`.
- Bold in an `S` column needs `\usepackage{etoolbox}`,
  `\robustify\bfseries` and, in `siunitx` 3, `detect-weight=true` together with
  `mode=text`. Then write `\bfseries 81.2`.
- Put units in the heading, not in each cell.
- Give one column the same number of decimals all the way down.
- Long text: `p{4cm}`, or `X` in `tabularx` with `\begin{tabularx}{\linewidth}{l X}`.

## Too wide

Try these in order:

1. Remove columns that are constant or never discussed, and say so in the
   caption.
2. Shorten headings and explain them in the caption.
3. Swap rows and columns.
4. `\small` after `\centering`, and `\setlength{\tabcolsep}{4pt}`.
5. `table*` in a two-column paper.
6. `sidewaystable` from `rotating`.

Avoid `\resizebox{\linewidth}{!}{...}`. The letters end up a different size in
every table, and often too small to print.

Tables longer than a page need `longtable`, which isn't put inside `table` and
doesn't work in two-column mode.

## Check before you hand it over

- The table compiles, and the log has no "Overfull \hbox" for it.
- Each row has the same number of `&`, counting `\multicolumn` as what it spans.
- Each `&`, `%`, `_` and `#` inside text is escaped: `\&`, `\%`, `\_`, `\#`.
- The caption comes before the tabular, with the label after the caption.
- What is bold really is the best value, and ties are treated alike.
- All values are the same as before.

Say what you changed in the layout and confirm that no values changed.
