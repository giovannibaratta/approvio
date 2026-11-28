/** A domain entity with the optimistic concurrency version read from persistence. */
export type Versioned<T> = T & {
  readonly occ: bigint
}
