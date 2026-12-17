---
name: reproducible-method
description: Write or check a method section so that someone else could repeat the work from the paper alone. Use for methods, experimental setup, data description, or when a reviewer asks for missing details.
license: MIT
metadata:
  author: Texo
  version: "1.0"
---

# A method others can repeat

The test: could a capable person in the field repeat this without writing to
the authors? Read the section as that person.

## Find what is missing

Go through the list that fits the work and note where each answer is. Report
missing answers to the author as questions. Never invent numbers, settings,
citations or results to make the section look complete, and don't fill in a
"usual" value.

Every kind of study:
- What was the input, where did it come from, which version or date?
- What was left out, by what rule, and how many items did that remove?
- What was decided before seeing the results, and what after?
- Which software and versions? Which parts are public, and where?

Experiments with people:
- Who took part, how were they found, how many started and finished?
- How were they assigned? Who knew the assignment?
- What exactly did they do, see and answer?
- Ethics approval and consent, in the words the journal asks for.

Laboratory or field work:
- Materials with supplier and grade, instruments with model and settings.
- Amounts, temperatures, times, with units.
- What counts as one sample. Are repeats separate samples or the same one
  measured again?

Computation and machine learning:
- Data split, and how it was made. Could the same item be on both sides?
- All settings, and how they were chosen. On which data?
- How many runs, with which seeds, on what hardware, for how long?
- How the baselines were set up, and whether they had the same tuning.

Theory:
- Every assumption, and where it is used.
- The definitions needed to read the statement.

## Write it

- Use the order in which the work was done. One step, one paragraph.
- Say why when a reader would ask: "We used X because Y."
- Past tense for what was done, present for what the method is.
- Name things once and keep the name. "Dataset", "corpus" and "collection" for
  one thing look like three things.
- Give exact values instead of "briefly", "standard conditions", "a small
  number" and "appropriate".
- If a step follows an earlier paper, cite it, then still say what was done and
  what was changed.
- Move long lists of settings to a table or an appendix and point to it.

## LaTeX

- Units with `siunitx`: `\qty{25}{\celsius}`, `\qty{3.2}{\milli\litre}`,
  `\num{12000}`. Versions before 3 use `\SI{25}{\celsius}`. Keep the form the
  paper already has, and don't add the package without asking.
- Without it, put a thin space between number and unit: `25\,mm`.
- Use an equation when words would be ambiguous, and define every symbol next to
  it.
- For an algorithm, use the package the paper already loads, such as
  `algorithm2e` or `algpseudocode`. They don't work together.

## Check before you hand it over

- Each result in the paper has its procedure here.
- Each procedure here leads to a result, or says why it doesn't.
- Counts agree: the numbers kept and left out add up to the total.
- Names, symbols and units are the same as in the results.

Give the text, then a list of questions for the author, most important first.
