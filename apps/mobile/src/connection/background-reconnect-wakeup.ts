import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

const listeners = new Set<() => void>();

export function requestBackgroundReconnectWakeup(): void {
  for (const listener of Array.from(listeners)) {
    listener();
  }
}

export const backgroundReconnectWakeups: Stream.Stream<"network-changed"> = Stream.callback(
  (queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = () => {
          Queue.offerUnsafe(queue, "network-changed");
        };
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }),
      (unsubscribe) => Effect.sync(unsubscribe),
    ).pipe(Effect.asVoid),
);
