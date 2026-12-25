/** Work that takes turns by size: what does not fit now waits, in order of arrival. */
export interface Turns {
  /** Runs `task` once `size` fits. A size beyond the whole capacity waits to be alone. */
  run<T>(size: number, task: () => Promise<T>): Promise<T>;
}

export function createTurns(capacity: number): Turns {
  let used = 0;
  const waiting: { size: number; start: () => void }[] = [];
  const advance = () => {
    // Strictly in order: were a small one to overtake, a big one could wait forever.
    while (waiting[0] && used + waiting[0].size <= capacity) {
      const next = waiting.shift()!;
      used += next.size;
      next.start();
    }
  };
  return {
    async run(size, task) {
      const taken = Math.min(size, capacity);
      await new Promise<void>((start) => {
        waiting.push({ size: taken, start });
        advance();
      });
      try {
        return await task();
      } finally {
        used -= taken;
        advance();
      }
    },
  };
}
