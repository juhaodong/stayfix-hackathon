/**
 * The one order messages are read in: by time, then in the order they were stored (two
 * messages stored in the same millisecond keep their order). Newest first for "the last one".
 */
export const MESSAGE_ORDER = { createdAt: "asc", seq: "asc" } as const;
export const MESSAGE_ORDER_NEWEST = { createdAt: "desc", seq: "desc" } as const;
