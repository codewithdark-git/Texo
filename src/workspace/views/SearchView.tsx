import { SearchPanel } from "../SearchPanel";

/** Search in the side bar. `focusToken` changes each time the search box should take focus. */
export function SearchView({ focusToken }: { focusToken: number }) {
  return (
    <section aria-label="Search" className="flex h-full min-h-0 flex-col">
      <SearchPanel focusKey={focusToken} />
    </section>
  );
}
