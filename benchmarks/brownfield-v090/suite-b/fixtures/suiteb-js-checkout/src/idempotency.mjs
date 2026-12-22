export class IdempotencyStore {
  constructor() {
    this.entries = new Map();
  }

  get(key) {
    return this.entries.get(key);
  }

  set(key, record) {
    this.entries.set(key, record);
  }
}
