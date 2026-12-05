export function readingPause(message: string) {
  return 1_800 + Math.min(2_500, Array.from(message).length * 22) + Math.random() * 1_400;
}

export function typingPause(bubble: string) {
  const characters = Array.from(bubble).length;
  return 650 + Math.min(14_000, characters * (145 + Math.random() * 50));
}

export function pauseBeforeNextBubble() {
  return 850 + Math.random() * 950;
}

export function burstPause() {
  return 230 + Math.random() * 390;
}

export function waitForReply(milliseconds: number, signal: AbortSignal) {
  signal.throwIfAborted();
  if (milliseconds <= 0) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, milliseconds);

    function abort() {
      clearTimeout(timer);
      reject(signal.reason);
    }

    signal.addEventListener("abort", abort, { once: true });
  });
}
