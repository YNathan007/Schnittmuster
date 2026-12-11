/** Einfaches Rückgängig/Wiederholen über gespeicherte Zustände (Text-Schnappschüsse). */
export class History {
  private undoStack: string[] = [];
  private redoStack: string[] = [];

  constructor(private snapshot: () => string) {}

  /** Vor jeder Änderung aufrufen: merkt sich den aktuellen Zustand. */
  push() {
    this.undoStack.push(this.snapshot());
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
  }

  /** Letzten push() verwerfen, wenn sich doch nichts geändert hat. */
  discard() {
    this.undoStack.pop();
  }

  undo(): string | null {
    const prev = this.undoStack.pop();
    if (prev === undefined) return null;
    this.redoStack.push(this.snapshot());
    return prev;
  }

  redo(): string | null {
    const next = this.redoStack.pop();
    if (next === undefined) return null;
    this.undoStack.push(this.snapshot());
    return next;
  }
}
