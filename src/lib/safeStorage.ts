/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

class SafeLocalStorage {
  private memoryStorage: Record<string, string> = {};
  private isSupported: boolean;

  constructor() {
    try {
      if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
        window.localStorage.setItem('__storage_test__', 'test');
        window.localStorage.removeItem('__storage_test__');
        this.isSupported = true;
      } else {
        this.isSupported = false;
      }
    } catch (e) {
      this.isSupported = false;
    }
  }

  getItem(key: string): string | null {
    if (this.isSupported && typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        return window.localStorage.getItem(key);
      } catch (e) {
        // Fallback to memory
      }
    }
    return this.memoryStorage[key] !== undefined ? this.memoryStorage[key] : null;
  }

  setItem(key: string, value: string): void {
    if (this.isSupported && typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        window.localStorage.setItem(key, value);
        return;
      } catch (e) {
        // Fallback to memory
      }
    }
    this.memoryStorage[key] = String(value);
  }

  removeItem(key: string): void {
    if (this.isSupported && typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        window.localStorage.removeItem(key);
        return;
      } catch (e) {
        // Fallback to memory
      }
    }
    delete this.memoryStorage[key];
  }

  clear(): void {
    if (this.isSupported && typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      try {
        window.localStorage.clear();
        return;
      } catch (e) {
        // Fallback to memory
      }
    }
    this.memoryStorage = {};
  }
}

export const safeLocalStorage = new SafeLocalStorage();
