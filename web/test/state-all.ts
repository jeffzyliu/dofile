// Import this with `await import`, after setting the globals that the state modules read as they load (localStorage,
// matchMedia).

const { hookState } = await import("#app/dev/hook-state.ts");

export const S = hookState();
