<div align="center">

<img src="src-tauri/icons/128x128.png" alt="Texo logo" width="96" height="96">

# Texo

**Write LaTeX on your own computer, with the PDF beside you and an AI that helps when you ask.**

[![Latest release](https://img.shields.io/github/v/release/codewithdark-git/Texo?label=download&color=1f6f54)](https://github.com/codewithdark-git/Texo/releases/latest)
![Windows and Linux](https://img.shields.io/badge/platform-Windows%20%7C%20Linux-475569)
[![MIT license](https://img.shields.io/badge/license-MIT-16a34a)](LICENSE)

**[Download Texo 2.1 →](https://github.com/codewithdark-git/Texo/releases/latest)**

Free · Works offline · No account · Your projects stay plain folders

![Texo: the LaTeX source on the left and the live PDF on the right](docs/screenshots/editor.png)

</div>

## Why Texo

- 📁 **Your files stay yours.** A project is an ordinary folder on your disk. It still opens in any other LaTeX editor.
- ⚡ **Nothing else to install.** A LaTeX engine comes with the app. If you already have MiKTeX or TeX Live, Texo uses it.
- 📝 **From results to a first draft.** Describe your idea and add your result files. You check the numbers and the outline, and Texo's agents write the draft.
- 👀 **See the result as you write.** Save, and the PDF beside the editor updates. Every error links to the line that caused it.
- ✍️ **Code or Visual.** Write LaTeX source, or switch to Visual mode and write in a rendered page, like a word processor.
- 🤖 **AI help, only if you want it.** Chat about your paper, fix compile errors, get a reviewer-style report, draft your response to reviewers. You bring your own key, and nothing changes until you accept it.
- 📚 **A paper library for all your projects.** Find papers, check your citations and add BibTeX in one click.
- ↩️ **Every change can be undone.** Texo keeps a version history of each project, so anything you or the AI did can be rolled back.

## What's new in 2.1

- **Write a paper:** from your idea and result files to a first draft, with you checking the facts and the outline on the way.
- **Tasks continue after a stop,** from the last finished step, even after you close Texo.
- **Tasks can search** scientific papers, public datasets and open sources such as Wikipedia without an account. To search the whole web, add a Tavily or Brave key, or your own SearXNG server, in Settings.
- **Python for a project:** a task can analyse your data in an environment of its own, once you allow it.
- **Polish the writing,** section by section, with citations, labels and maths left alone.
- **Extensions:** install skills that tell the AI how to do a kind of work.
- **Compile any `.tex` file** you open, not only the project's main document.

[Read the full release notes →](https://github.com/codewithdark-git/Texo/releases/tag/v2.1.0)

## A tour

### Pick up where you left off

The start page shows the paper you compiled last, with its first page. Your other projects are listed below it.

![The start page with the latest paper on top and all projects below](docs/screenshots/start.png)

### Write a paper from your results

Open **Write a paper** in the left bar. You describe the idea and tick your result files. Texo lists every number it found, with the file and line it came from, and you correct the list. Then you check the outline. After that several agents find papers to cite, write the sections, draw the charts from your data and read the whole draft.

Result numbers come only from facts you confirmed or a calculation made with them, and a missing result shows as **[TBD]**. It is a first draft: check every claim, number and citation before you use it.

### Write in Code or Visual mode

Switch any file between **Code** and **Visual** with one click (or Ctrl+Shift+Y). Visual mode shows your document as pages, with rendered maths, tables, figures and citations. A toolbar handles fonts, lists, links and page setup, and you can type Markdown-style shortcuts like `# ` for a heading. Both modes edit the same file, so nothing is lost when you switch.

![Visual mode: the paper shown as a rendered page, with the PDF on the right](docs/screenshots/visual.png)

### Ask the AI about your paper

Press Ctrl+J to open the **Chat** tab next to your files. Answers come with maths and code rendered. Use **+** to attach files or images, or type **/** for an agent:

- **/write** opens the page that takes your idea and results to a first draft.
- **/fix** compiles your paper and fixes the errors, up to three rounds, until it builds.
- **/review** reviews your paper like a venue's reviewers would (NeurIPS, ICLR, ACL, CVPR, journals, a thesis committee and more), with an area-chair summary.
- **/respond** turns your reviews into a plan you approve, then drafts the response letter.
- **/polish** rewrites stiff passages, section by section.
- **/task** does what you describe, with files and pictures attached.

Agents work in the background. Each task has its own tab with its plan, every step and the reason for each change. When a task finishes, you review its changes side by side and keep only what you want. If it had to stop early, or you closed Texo, it continues from the last finished step.

![A background task with its plan, its steps and the reason for each change](docs/screenshots/task.png)

![The Chat tab with a question about the paper and an answer with maths](docs/screenshots/chat.png)

### Find and cite papers

Open **Papers** in the left bar to search your library as you type, even offline, or search online across Semantic Scholar, arXiv and Crossref (plus OpenAlex with a key). You'll see which papers are already in your project, and you can add a paper to your `.bib` in one click, with Undo. **Check all citations** looks up every entry in your bibliography and flags the ones that don't match.

![The Papers view with the papers cited in the project and those saved for later](docs/screenshots/papers.png)

### And the everyday things

- **Projects:** a list or a grid of all your papers, ten templates (paper, two-column paper, report, thesis, lecture notes, assignment, slides, letter, CV, blank), `.zip` import and export.
- **Editor:** completions for commands, labels, citations and file paths. The equation you are writing is drawn as you type. Also go to any file (Ctrl+P) or command (Ctrl+Shift+P), search and replace across the project, and an outline with word counts.
- **Compiling:** automatic on save, with pdfLaTeX, XeLaTeX or LuaLaTeX. BibTeX and Biber run on their own. The Problems panel explains errors in plain words and can hand them to the fixer agent.
- **PDF:** zoom, search, dark pages, and double-click to jump to the source (SyncTeX). A fresh `main.pdf` is always saved in your project.
- **History:** Texo saves versions as you work, before each compile and before each AI run. Compare, restore a file or the whole project, or undo an AI run. No git needed.
- **Three looks, each dark and light,** and the window opens where you left it.

## Install

Download the latest version from the **[releases page](https://github.com/codewithdark-git/Texo/releases/latest)**. You don't need to install LaTeX separately.

| System | File | How |
|---|---|---|
| **Windows 10/11** | `Texo_…_x64-setup.exe` | Run it. The installer isn't code-signed yet, so if SmartScreen warns you, choose **More info → Run anyway**. |
| **Linux** (any distribution) | `Texo_…_amd64.AppImage` | Make it executable (`chmod +x`), then run it. |
| **Debian / Ubuntu** | `Texo_…_amd64.deb` | `sudo apt install ./Texo_…_amd64.deb` |

The first time you compile, Texo downloads the common LaTeX packages once (about 90 MB). After that it works offline.

## AI with your own key

The AI features are optional, and Texo has no server of its own. Your requests go straight from your computer to the AI service you pick.

- **NVIDIA is the default, and its key is free:** create one at build.nvidia.com and paste it into **Settings**. Claude, OpenRouter, Groq, Gemini and any OpenAI-compatible service work too.
- Keys stay in your system's credential store. They never appear in settings files, logs or error messages.
- Before anything is sent for the first time, Texo shows you what it sends and where. One switch in Settings turns all AI off.

## Safe by design

- Projects you download can't run their own build scripts until you trust them, and shell escape is always off.
- BibTeX fetched from the internet is checked before it goes into your bibliography, so it can't run code when your paper compiles.
- AI agents work on a private copy of your project. Your files change only after you review and accept their changes.
- Agents run Python only in projects where you allowed it. This is an environment, not a security sandbox: such a program can reach the rest of your computer, so allow it only for work you trust. Your AI keys never go into it.

## Keyboard shortcuts

<details>
<summary>Show the most useful shortcuts</summary>

| Keys | Action |
|---|---|
| Ctrl+Enter | Compile |
| Ctrl+P | Go to a file |
| Ctrl+Shift+P | Find and run any command |
| Ctrl+Shift+E | Explorer |
| Ctrl+Shift+F | Search in all files |
| Ctrl+Shift+Y | Switch between Code and Visual |
| Ctrl+J | Go to the chat |
| Ctrl+Shift+J | Background tasks |
| Ctrl+Alt+J | Show the cursor's position in the PDF |
| Double-click PDF | Jump to the source line |
| Ctrl+W / Ctrl+Tab | Close tab / next tab |
| Ctrl+, | Settings |
| Ctrl+Shift+/ | All shortcuts |

</details>

## Support Texo

Texo is free and has no ads. If it helps you, use **Support Texo** in the app (in the left bar, on the start page or in About) to help fund its development. Starring the repository and telling a friend helps too. ⭐

## Roadmap

- **Next:** Zotero, and a test suite of real arXiv papers.
- **Later:** a Beamer presentation mode, collaboration, Git sync, and macOS.

Ideas and bug reports are welcome in [Issues](https://github.com/codewithdark-git/Texo/issues).

## Build it yourself

<details>
<summary>For developers</summary>

Texo is built with Tauri (Rust) and React. You need Node 24+, pnpm and Rust (stable). On Windows, also the Visual Studio Build Tools with the C++ workload. On Linux, the [Tauri system packages](https://v2.tauri.app/start/prerequisites/#linux).

```bash
pnpm install
```

```bash
pnpm tauri dev
```

```bash
pnpm check
```

```bash
pnpm tauri build
```

`pnpm check` runs the same checks as CI. `pnpm tauri build` makes the installers for your system.

</details>

## License

[MIT](LICENSE)
