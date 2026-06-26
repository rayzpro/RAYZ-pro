import { initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { 
  initializeFirestore, 
  getFirestore,
  doc, 
  getDoc, 
  getDocs, 
  setDoc, 
  addDoc, 
  collection, 
  serverTimestamp, 
  query, 
  orderBy, 
  limit, 
  onSnapshot, 
  getDocFromServer,
  getDocFromCache,
  persistentLocalCache,
  persistentMultipleTabManager
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';

const app = initializeApp(firebaseConfig);

let isIframe = false;
try {
  isIframe = typeof window !== 'undefined' && window.self !== window.top;
} catch (e) {
  isIframe = true;
}

// Check if IndexedDB is available and not blocked by iframe/sandbox policies
let isIndexedDbAvailable = false;
try {
  isIndexedDbAvailable = typeof window !== 'undefined' && !!window.indexedDB;
} catch (e) {
  isIndexedDbAvailable = false;
}

let firestoreDb: any;
if (!isIframe && isIndexedDbAvailable) {
  try {
    firestoreDb = initializeFirestore(app, {
      localCache: persistentLocalCache({
        tabManager: persistentMultipleTabManager()
      }),
      experimentalForceLongPolling: true,
    }, firebaseConfig.firestoreDatabaseId || undefined);
  } catch (err) {
    console.warn("Firestore persistent cache failed, trying with simple memory cache:", err);
    try {
      firestoreDb = initializeFirestore(app, {
        experimentalForceLongPolling: true,
      }, firebaseConfig.firestoreDatabaseId || undefined);
    } catch (err2) {
      console.warn("Firestore basic initialize failed, falling back to standard getFirestore:", err2);
      firestoreDb = getFirestore(app);
    }
  }
} else {
  console.log("RAYZ Pro: Iframe or restricted storage environment, using standard Firestore client with memory cache");
  try {
    firestoreDb = initializeFirestore(app, {
      experimentalForceLongPolling: true,
    }, firebaseConfig.firestoreDatabaseId || undefined);
  } catch (err) {
    firestoreDb = getFirestore(app);
  }
}

export const db = firestoreDb;
export const auth = getAuth(app);
export const googleProvider = new GoogleAuthProvider();

export async function loginWithGoogle() {
  try {
    const result = await signInWithPopup(auth, googleProvider);
    return result.user;
  } catch (error) {
    console.error('Login error:', error);
    throw error;
  }
}

export { getDocFromCache };

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
  }
}

export function handleFirestoreError(error: unknown, operationType: OperationType, path: string | null) {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
    },
    operationType,
    path
  };
  console.warn('Firestore Degrading Gracefully (Operating Offline): ', JSON.stringify(errInfo));
}

// Test connection helper
export async function testConnection() {
  try {
    await new Promise(resolve => setTimeout(resolve, 3000));
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    console.warn("Firestore background connection status:", error instanceof Error ? error.message : error);
  }
}
// Removed auto-testConnection call on load to prevent cross-origin iframe network noise
