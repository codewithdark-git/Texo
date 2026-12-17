---
name: figure-and-table-captions
description: Write captions that let a reader understand a figure or table without the text around it. Use for new captions, weak captions such as "Results of the experiment", or checking all floats in a paper.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Captions that stand alone

Many readers look at the figures before the text. The caption has to tell them
what they see and what to notice.

## Before you write

1. Look at the figure or table itself. If it is a picture you can't open, ask the
   author what it shows. Don't describe a figure from its file name.
2. Read where the text refers to it.
3. Never invent numbers, citations or results. A caption may only state what the
   figure or the paper shows.

## What goes in

In this order:

1. A title in one phrase or sentence. Either what it shows ("Error against
   sample size for five methods") or what it means ("Error falls until about
   1000 samples"). Use one kind throughout the paper, and the second only if the
   figure really shows it.
2. What the parts are: axes with units, colours, line styles, symbols, panels
   (a), (b), (c).
3. What the error bars or bands are, and how many cases or runs they come from.
4. Conditions needed to read it: data set, setting, scale ("logarithmic axis").
5. Abbreviations that only appear here.
6. Where it comes from, if it was taken or adapted from elsewhere.

Leave out the method, the discussion and anything the reader can't see.

## Examples

Weak: "Results."

Better: "Reading time for pages with and without headings. Dots are
participants, lines are medians, \(n = 39\). Lower is faster."

Weak: "Architecture of our model."

Better: "The model reads a page in two passes. Grey boxes are trained, white
boxes are fixed. Numbers give the size of each output."

## LaTeX

```latex
\begin{figure}[tb]
  \centering
  \includegraphics[width=\linewidth]{figures/reading-time}
  \caption[Reading time with and without headings]{Reading time for pages with
    and without headings. Dots are participants, lines are medians,
    \(n = 39\). Lower is faster.}
  \label{fig:reading-time}
\end{figure}
```

- `\label` goes after `\caption` (or inside it). Before it, the reference gives
  the number of the section.
- Figures usually have the caption below, tables above. Follow the template.
- The text in square brackets is the short form for the list of figures. Use it
  when the caption is long.
- Use `\centering`, not the `center` environment, which adds space.
- Commands that break in captions, such as footnotes and `\verb`, stay out. If a
  fragile command is needed, put `\protect` before it.
- `subcaption` gives panels their own `\caption` and `\label`. Don't load it
  together with the older `subfig`.
- Don't type "Figure 3" in the caption or the text. Use `\ref` or `\cref`.

## Colour

Don't let colour carry the meaning alone. If the caption says "the red line",
also give a line style or a marker, or suggest that to the author.

## Check the whole paper

- Every figure and table is mentioned in the text, and in order.
- Every `\ref` has its `\label`.
- Captions have the same form: all sentences with a full stop, or none.
- The names in captions are the names in the text.
- Numbers in captions agree with the figure and the text.

Give the new captions, and list every figure you could not look at and anything
the author has to confirm.
