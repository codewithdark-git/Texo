---
name: honest-results
description: Write or check a results or discussion section so that claims match the evidence. Use for results, discussion, conclusions, or when the user worries about overclaiming.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Results without overclaiming

Reviewers forgive a small effect. They don't forgive a claim the data can't
carry.

## Work from the evidence

1. Read the tables, figures and any data files in the project.
2. For each claim in the text, find the number that supports it.
3. Sort the claims:
   - supported as written
   - supported in a narrower form
   - not supported by anything in the project
4. Fix the second kind. Show the third kind to the author and ask.

Never invent numbers, citations or results, and never change a number to fit a
sentence. If the text and a table disagree, report both values and where they
are. Only the author knows which one is right.

## Order

- Start with the result that answers the question in the introduction.
- One paragraph per finding: the finding, the number, where to see it, then what
  it was compared with.
- Say what didn't work or showed no difference. Put it here, not in a footnote.
- Keep what was found apart from what it might mean. "Why" goes in the
  discussion, or is clearly marked as a possible reason.

## Match the word to the evidence

- "Causes", "leads to", "improves": only with an experiment that can show a
  cause. Otherwise "is associated with" or "is higher when".
- "Proves": for mathematics. Data "show", "support" or "are consistent with".
- "Significant": only with a test, and give the test. Significant doesn't mean
  large.
- "No significant difference" isn't "the same". Say how big a difference the
  study could have seen, or give the interval.
- "Robust", "general": name what was varied. Three data sets are three data
  sets.
- "Outperforms": on which measure, on which data, by how much, over how many
  runs?
- "Always", "never", "all": check for the exception.

## Comparisons

- Give both values, not only the difference: "81.2 compared with 79.5".
- Percent and percentage points aren't the same. From 40% to 50% is 10 points,
  or 25 percent.
- A ratio needs its base: "twice as fast" as what?
- Report spread next to the mean, and say which one it is: standard deviation,
  standard error or an interval.
- If the spreads overlap a lot, don't call one method better without a test.
- Compare with the strongest baseline in the table, not the weakest.
- Don't report only the settings where the method wins. If results were picked,
  say how.

## Limits

State each limit where a reader needs it, then gather them once. A useful limit
has a consequence: "All participants were students, so the effect may be smaller
in older groups." Avoid limits that only sound modest, such as "more data would
help".

## LaTeX

- Point to the table or figure for every number: `(\cref{tab:main})` with
  `cleveref`, or `(Table~\ref{tab:main})`.
- Use the same rounding in the text as in the table.
- Math minus, not a hyphen: `$-0.3$`.

## Check before you hand it over

- Each claim in the abstract and conclusion has a sentence here.
- No result first appears in the conclusion.
- Someone who reads only the tables would agree with the text.

Give the changes as a list: the old claim, the new one, and the number behind
it.
