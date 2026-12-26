export class SequentialPromiseQueue {
  #tail: Promise<unknown> = Promise.resolve();

  async enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = this.#tail.then(task);
    // a failed task does not stop the queue
    this.#tail = run.catch(() => {});
    return run;
  }
}
