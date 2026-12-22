export const BATCH = 40;

export const fullBatch = (sent: number) => sent === BATCH;

export const inBatches = <T>(items: readonly T[], size: number): readonly (readonly T[])[] => Array.from({ length: Math.ceil(items.length / size) }, (_, n) => items.slice(n * size, (n + 1) * size));
