import type { BuiltinEnrichment } from './generated/types.gen.js';

/** `enrichment.builtin.structure` of a message. */
export type Structure = NonNullable<BuiltinEnrichment['structure']>;
type Detected = Extract<Structure, { parts: unknown }>;
/** One part of a mail: its own text, or an earlier mail quoted or forwarded in it. */
export type StructurePart = Detected['parts'][number];
/** A paragraph, list, quote, signature or image of a part. */
export type StructureBlock = StructurePart['blocks'][number];

/** An earlier mail embedded in this one. */
export type EmbeddedPart<M> = {
  /** The part as the structure holds it. */
  part: StructurePart;
  /** 1 for a part embedded in the mail's own text, 2 for one embedded in that part, and so on. */
  depth: number;
  /** The thread message this part quotes, matched by Message-ID; null when none matches. */
  message: M | null;
};

/** A mail split into the text its author wrote and the earlier mails embedded in it. */
export type StructureView<M> = {
  /** The blocks the mail's author wrote. */
  own: StructureBlock[];
  /** The embedded parts in the order the mail holds them. */
  embedded: EmbeddedPart<M>[];
};

const normalizeId = (id: string) => id.trim().replace(/^<|>$/g, '');

/**
 * Resolves `enrichment.builtin.structure` of a message into the blocks its
 * author wrote and the earlier mails embedded in it, each with its nesting
 * depth and the message of `threadMessages` it quotes, matched by Message-ID.
 *
 * `detected: false` still carries the mail's own text, so it resolves to that
 * with nothing embedded. A part that only repeats pieces of another, such as
 * the lines an inline answer quotes, is left out, since the part it comes
 * from holds its text. Null when the structure is absent, the step failed or
 * the text was cut, since a partial structure would misplace text.
 */
export function structureView<M extends { internetMessageId?: string | null }>(
  structure: Structure | null | undefined,
  threadMessages: readonly M[] = [],
): StructureView<M> | null {
  if (!structure || 'error' in structure || !('parts' in structure) || structure.truncated) {
    return null;
  }
  const byId = new Map(structure.parts.map((p) => [p.id, p]));
  const depth = (part: StructurePart): number => {
    let d = 0;
    const seen = new Set<number>();
    for (let p: StructurePart | undefined = part; p?.embeddedIn != null && !seen.has(p.id); ) {
      seen.add(p.id);
      d++;
      p = byId.get(p.embeddedIn);
    }
    return d;
  };
  const byMessageId = new Map<string, M>();
  for (const m of threadMessages) {
    if (m.internetMessageId) byMessageId.set(normalizeId(m.internetMessageId), m);
  }
  const own = structure.parts.find((p) => p.kind === 'self' && p.embeddedIn == null);
  return {
    own: own?.blocks ?? [],
    embedded: structure.parts
      .filter((p) => p !== own && p.fragmentOf === undefined)
      .map((part) => {
        const id = part.header?.internetMessageId;
        return {
          part,
          depth: depth(part),
          message: (id && byMessageId.get(normalizeId(id))) || null,
        };
      }),
  };
}
