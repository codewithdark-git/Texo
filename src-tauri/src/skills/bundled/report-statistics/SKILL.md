---
name: report-statistics
description: Report statistical tests, estimates and uncertainty completely and in the right LaTeX form. Use when a paper has p-values, means with spread, confidence intervals, regressions, or a reviewer asks about the statistics.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# Reporting statistics

A reader should be able to see what was tested, on how much data, how large the
effect is, and how sure we can be.

## Rules

- Never invent numbers, citations or results. If a test statistic, a degree of
  freedom or an interval isn't in the project, ask for it. Don't work one out
  from other values unless the author wants that and can check it.
- Don't change which test was used. If the choice looks wrong, say why and leave
  the decision to the author.
- Don't search for a different test because the first one gave a large p-value.

## What each result needs

1. What was compared, in words.
2. The name of the test, and whether it was one- or two-sided.
3. The size of the sample in each group, and what one unit is (a person, a
   measurement, a run).
4. The estimate with its unit: a difference, a ratio, a slope.
5. Its uncertainty, normally a 95% confidence interval.
6. The test statistic with its degrees of freedom, and the p-value.
7. What was done about several tests, if there were several.

Example:

```latex
Reading time was shorter with headings (mean difference \(-4.1\)\,s,
95\% CI \([-6.0, -2.2]\); two-sided paired \(t\)-test,
\(t(38) = -4.37\), \(p < .001\), \(n = 39\)).
```

## P-values

- Give the value: `\(p = .032\)`, not `\(p < .05\)`. Below .001 write
  `\(p < .001\)`. Never `\(p = .000\)`.
- Some styles drop the zero before the point (APA), others keep it. Follow the
  journal and be consistent.
- A p-value isn't the chance that the hypothesis is true, and it says nothing
  about the size of the effect.
- `\(p = .06\)` isn't "almost significant" or "a trend". Report the estimate and
  its interval.
- A large p-value doesn't show that there is no effect.
- One group significant and the other not doesn't show that the groups differ.
  That needs a test of the difference.

## Means and spread

- Say what follows the plus-minus sign: standard deviation, standard error or
  half an interval. `\(5.2 \pm 0.4\)` alone can't be read.
- Standard deviation describes the data. Standard error describes how sure the
  mean is.
- With skewed data or few values, give the median and the range or quartiles.
- For repeated runs of a program, give the number of runs and what changed
  between them.

## Models

- Say what the outcome is, what is in the model, and why.
- Give coefficients with intervals and units: "per additional year", not "age:
  0.3".
- Say how missing values were handled and how many there were.
- For an odds ratio, don't write "times as likely". Odds aren't probabilities.

## Rounding

- As many digits as the data carry, usually two or three that matter.
- The same number of decimals for an estimate and its interval.
- Percentages from fewer than about 50 cases: give the counts too, "7 of 12".

## LaTeX

- Statistics letters are in math mode: `\(t\)`, `\(F(2, 57)\)`, `\(\chi^2(1)\)`,
  `\(r\)`, `\(n\)`.
- Signs too: `\(-0.3\)`, `\(\pm\)`, `\(\times\)`.
- `\%` for percent, `\,` between a number and its unit.
- Keep the paper's own style of `$...$` or `\(...\)`.

## Check before you hand it over

- Sample sizes agree in the method, the text, the tables and the figures.
- Degrees of freedom fit the sample size and the test. Point out the ones that
  don't.
- The estimate lies inside its interval. A 95% interval that contains zero goes
  with a p-value above .05, for the same test.

List everything that is missing or doesn't agree, with its file and line.
