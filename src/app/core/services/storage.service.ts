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

  /** Reads data scoped to this browser tab; never adopts a value from shared localStorage. */
  getSession<T>(key: string): T | null {
    try {
      const current = sessionStorage.getItem(key);
      return current === null ? null : (JSON.parse(current) as T);
    } catch {
      return null;
    }
  }

  setSession(key: string, value: unknown): void {
    try {
      sessionStorage.setItem(key, JSON.stringify(value));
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
  }
}
