/** A page of a cursor list: every `/v1` list answers in this shape. */
export type Page<T> = { data: T[]; nextCursor?: string | null };

/** Yields the items of every page, fetching a page only when the previous one is used up. */
export async function* paginate<T>(
  call: (cursor: string | undefined) => Promise<Page<T>>,
): AsyncGenerator<T, void, undefined> {
  let cursor: string | undefined;
  do {
    const page = await call(cursor);
    yield* page.data;
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
}
