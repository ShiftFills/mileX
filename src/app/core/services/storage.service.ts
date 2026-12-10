import { Injectable } from '@angular/core';

/** Thin, safe wrappers around localStorage and sessionStorage (JSON in/out, never throw). */
@Injectable({ providedIn: 'root' })
export class StorageService {
  get<T>(key: string): T | null {
    try {
      const raw = localStorage.getItem(key);
      return raw === null ? null : (JSON.parse(raw) as T);
    } catch {
      return null;
    }
  }

  set(key: string, value: unknown): void {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch {
      /* storage unavailable or full - ignore */
    }
  }

  remove(key: string): void {
    try {
      localStorage.removeItem(key);
    } catch {
      /* ignore */
    }
  }

  /** Reads tab-scoped data, migrating a legacy localStorage value on first access. */
  getSession<T>(key: string): T | null {
    let current: string | null;
    try {
      current = sessionStorage.getItem(key);
    } catch {
      return null;
    }
    if (current !== null) {
      try {
        localStorage.removeItem(key);
      } catch {
        /* legacy cleanup is best effort */
      }
      try {
        return JSON.parse(current) as T;
      } catch {
        return null;
      }
    }

    let legacy: string | null;
    try {
      legacy = localStorage.getItem(key);
    } catch {
      return null;
    }
    if (legacy === null) return null;
    try {
      sessionStorage.setItem(key, legacy);
    } catch {
      return null;
    }
    try {
      localStorage.removeItem(key);
    } catch {
      /* legacy cleanup is best effort */
    }
    try {
      return JSON.parse(legacy) as T;
    } catch {
      return null;
    }
  }

  setSession(key: string, value: unknown): void {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
      localStorage.removeItem(key);
    } catch {
      /* storage unavailable or full - ignore */
    }
  }

  removeSession(key: string): void {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* ignore */
    }
    // Also clear any legacy persistent auth value if it predates the migration.
    this.remove(key);
  }
}
