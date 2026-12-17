/** A page of a cursor list: every `/v1` list answers in this shape. */
export type Page<T> = {
  /** The items of this page. */
  data: T[];
  /** The cursor of the next page; null or absent on the last one. */
  nextCursor?: string | null;
};

/**
 * Iterates over the items of a cursor list, fetching the next page only when
 * the items of the current one are used up.
 *
 * ```ts
 * for await (const message of paginate((cursor) => inboxcnx.messages.list({ query: { cursor } }))) { … }
 * ```
 */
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
