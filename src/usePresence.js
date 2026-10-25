import { useEffect, useState } from "react";
import {
  onDisconnect,
  onValue,
  ref,
  remove,
  serverTimestamp,
  set,
} from "firebase/database";
import { firebasePresenceConfigured, firebaseRealtimeDb } from "./firebase.js";

export function usePresence(user, contactUids = []) {
  const [online, setOnline] = useState({});
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!user || !firebasePresenceConfigured || !firebaseRealtimeDb) {
      setConnected(false);
      setError("");
      return undefined;
    }
    let active = true;
    const presenceSessionId =
      globalThis.crypto?.randomUUID?.() ||
      `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const connectionRef = ref(
      firebaseRealtimeDb,
      `status/${user.uid}/${presenceSessionId}`,
    );
    const connectedRef = ref(firebaseRealtimeDb, ".info/connected");
    const unsubscribe = onValue(connectedRef, (snapshot) => {
      if (snapshot.val() !== true) {
        setConnected(false);
        return;
      }
      setError("");
      setConnected(true);
      void onDisconnect(connectionRef)
        .remove()
        .then(() =>
          set(connectionRef, {
            state: "online",
            lastChanged: serverTimestamp(),
          }),
        )
        .catch((presenceError) => {
          if (!active) return;
          setConnected(false);
          setError(`Could not register online presence: ${presenceError.message}`);
        });
    }, (presenceError) => {
      setConnected(false);
      setError(`Could not connect to Realtime Database: ${presenceError.message}`);
    });
    return () => {
      active = false;
      unsubscribe();
      void remove(connectionRef).catch((presenceError) => {
        console.error("Could not remove the Realtime Database presence session.", presenceError);
      });
    };
  }, [user?.uid]);

  useEffect(() => {
    if (!user || !firebasePresenceConfigured || !firebaseRealtimeDb) {
      setOnline({});
      return undefined;
    }
    const subscriptions = contactUids.map((uid) =>
      onValue(
        ref(firebaseRealtimeDb, `status/${uid}`),
        (snapshot) => {
          const sessions = snapshot.val();
          const isOnline =
            sessions &&
            Object.values(sessions).some((session) => session?.state === "online");
          setOnline((current) => ({ ...current, [uid]: Boolean(isOnline) }));
        },
        (presenceError) => {
          setOnline((current) => ({ ...current, [uid]: false }));
          setError(`Could not read a contact's online status: ${presenceError.message}`);
        },
      ),
    );
    return () => subscriptions.forEach((unsubscribe) => unsubscribe());
  }, [user?.uid, contactUids.join("|")]);

  return { online, connected, configured: firebasePresenceConfigured, error };
}
