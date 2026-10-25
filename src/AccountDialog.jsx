import { useEffect, useReducer, useRef, useState } from "react";
import {
  ArrowLeft,
  Check,
  CircleUserRound,
  ImagePlus,
  LoaderCircle,
  LogIn,
  LogOut,
  Mail,
  ShieldCheck,
  UserRound,
  X,
} from "lucide-react";
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
} from "firebase/auth";
import {
  doc,
  runTransaction,
  serverTimestamp,
} from "firebase/firestore";
import { getDownloadURL, ref, uploadBytes } from "firebase/storage";
import {
  firebaseAuth,
  firebaseConfigured,
  firebaseDb,
  firebaseStorage,
  googleProvider,
} from "./firebase.js";
import {
  getProfilePhotoError,
  isValidAccountName,
  normalizeAccountName,
} from "./accountValidation.js";
import { describeFirebaseError } from "./firebaseError.js";
import {
  createUsernameBase,
  isValidUsername,
  normalizeUsername,
} from "./usernameData.js";

async function uploadProfilePhoto(user, file) {
  if (!file) return user.photoURL || "";
  if (!firebaseStorage)
    throw new Error("Firebase Storage is not configured. Add VITE_FIREBASE_STORAGE_BUCKET or remove the photo.");
  const extension = file.type === "image/jpeg" ? "jpg" : file.type.split("/")[1];
  const imageRef = ref(firebaseStorage, `profile-images/${user.uid}/avatar.${extension}`);
  await uploadBytes(imageRef, file, { contentType: file.type });
  return getDownloadURL(imageRef);
}

async function updateOrCreateProfile(
  user,
  displayName,
  photoURL,
  requestedUsername = "",
) {
  const privateRef = doc(firebaseDb, "users", user.uid);
  const publicRef = doc(firebaseDb, "publicProfiles", user.uid);
  const savedUsername = await runTransaction(firebaseDb, async (transaction) => {
    const profileSnapshot = await transaction.get(privateRef);
    const currentProfile = profileSnapshot.exists() ? profileSnapshot.data() : {};
    const savedHandle = normalizeUsername(currentProfile.username || "");
    const preferred = requestedUsername
      ? normalizeUsername(requestedUsername)
      : isValidUsername(savedHandle)
        ? savedHandle
        : "";
    if (requestedUsername && !isValidUsername(preferred))
      throw new Error("Username must be 3–24 characters using lowercase letters, numbers, dots or underscores.");

    let username = preferred || createUsernameBase(displayName, user.email || "");
    let usernameRef = doc(firebaseDb, "usernames", username);
    let usernameSnapshot = await transaction.get(usernameRef);
    if (usernameSnapshot.exists() && usernameSnapshot.data().uid !== user.uid) {
      if (requestedUsername)
        throw new Error("That username is already taken. Choose another one.");
      const base = username;
      let suffix = 2;
      do {
        const digits = String(suffix++);
        username = `${base.slice(0, 23 - digits.length)}.${digits}`;
        usernameRef = doc(firebaseDb, "usernames", username);
        usernameSnapshot = await transaction.get(usernameRef);
      } while (usernameSnapshot.exists() && usernameSnapshot.data().uid !== user.uid && suffix < 10000);
      if (usernameSnapshot.exists() && usernameSnapshot.data().uid !== user.uid)
        throw new Error("Could not create a unique username. Please try again.");
    }

    const oldUsername = normalizeUsername(currentProfile.username);
    let oldUsernameRef = null;
    let oldUsernameSnapshot = null;
    if (oldUsername && oldUsername !== username) {
      oldUsernameRef = doc(firebaseDb, "usernames", oldUsername);
      oldUsernameSnapshot = await transaction.get(oldUsernameRef);
      if (oldUsernameSnapshot.exists() && oldUsernameSnapshot.data().uid !== user.uid)
        throw new Error("Your saved username is already in use. Contact support to recover it.");
    }
    transaction.set(
      usernameRef,
      { uid: user.uid, username, updatedAt: serverTimestamp() },
      { merge: true },
    );
    if (oldUsernameRef && oldUsernameSnapshot?.exists()) transaction.delete(oldUsernameRef);
    transaction.set(
      privateRef,
      {
        uid: user.uid,
        displayName,
        username,
        email: user.email || "",
        photoURL: photoURL || "",
        ...(currentProfile.createdAt ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    transaction.set(
      publicRef,
      {
        uid: user.uid,
        displayName,
        username,
        photoURL: photoURL || "",
        ...(currentProfile.createdAt ? {} : { createdAt: serverTimestamp() }),
        updatedAt: serverTimestamp(),
      },
      { merge: true },
    );
    return username;
  });
  return savedUsername;
}
export default function AccountDialog({
  open,
  onClose,
}) {
  const dialogRef = useRef(null);
  const photoInputRef = useRef(null);
  const [mode, setMode] = useState("signin");
  const [displayName, setDisplayName] = useState("");
  const [username, setUsername] = useState("");
  const [profileUsername, setProfileUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [photo, setPhoto] = useState(null);
  const [editingProfile, setEditingProfile] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [user, setUser] = useState(null);
  const [, refreshUser] = useReducer((version) => version + 1, 0);

  useEffect(() => {
    if (!firebaseConfigured || !firebaseAuth) return undefined;
    return onAuthStateChanged(
      firebaseAuth,
      (currentUser) => {
        setUser(currentUser);
        if (!currentUser) {
          setUsername("");
          setProfileUsername("");
          return;
        }
        const name = normalizeAccountName(
          currentUser.displayName || currentUser.email?.split("@")[0] || "",
        ).slice(0, 40);
        void updateOrCreateProfile(
          currentUser,
          isValidAccountName(name) ? name : "Member",
          currentUser.photoURL,
        )
          .then((savedUsername) => {
            setUsername(savedUsername);
            setProfileUsername(savedUsername);
          })
          .catch((profileError) =>
            setError(`Could not load your username: ${describeFirebaseError(profileError)}`),
          );
      },
      (authError) => setError(`Could not load account status: ${describeFirebaseError(authError)}`),
    );
  }, []);

  useEffect(() => {
    if (open && dialogRef.current && !dialogRef.current.open)
      dialogRef.current.showModal();
    else if (!open && dialogRef.current?.open) dialogRef.current.close();
  }, [open]);

  useEffect(() => {
    setError("");
    setNotice("");
    setPhoto(null);
    setEditingProfile(false);
  }, [mode, open]);

  function selectPhoto(event) {
    const file = event.target.files?.[0] || null;
    event.target.value = "";
    const validationError = getProfilePhotoError(file);
    if (validationError) {
      setError(validationError);
      return;
    }
    setError("");
    setPhoto(file);
  }

  async function persistUserProfile(currentUser, name, imageFile, requestedUsername = "") {
    const photoURL = await uploadProfilePhoto(currentUser, imageFile);
    const savedUsername = await updateOrCreateProfile(
      currentUser,
      name,
      photoURL,
      requestedUsername,
    );
    await updateProfile(currentUser, {
      displayName: name,
      photoURL,
    });
    setUser(currentUser);
    setUsername(savedUsername);
    setProfileUsername(savedUsername);
    refreshUser();
    return savedUsername;
  }

  async function submitEmail(event) {
    event.preventDefault();
    setError("");
    setNotice("");
    if (mode === "signup" && !isValidAccountName(displayName)) {
      setError("Enter a name between 2 and 40 characters.");
      return;
    }
    const photoError = getProfilePhotoError(photo);
    if (photoError) {
      setError(photoError);
      return;
    }
    if (photo && !firebaseStorage) {
      setError("Firebase Storage is not configured. Add VITE_FIREBASE_STORAGE_BUCKET or remove the photo.");
      return;
    }

    setBusy(true);
    try {
      if (mode === "signup") {
        const credential = await createUserWithEmailAndPassword(
          firebaseAuth,
          email.trim(),
          password,
        );
        const name = normalizeAccountName(displayName);
        try {
          await persistUserProfile(credential.user, name, photo);
        } catch (profileError) {
          setError(
            `Your account was created and you are signed in, but the profile could not be saved: ${describeFirebaseError(profileError)}`,
          );
          return;
        }
        try {
          await sendEmailVerification(credential.user);
          setNotice("Account created. Check your email for a verification link.");
        } catch (verificationError) {
          setNotice(
            `Account created, but the verification email could not be sent: ${describeFirebaseError(verificationError)}`,
          );
        }
      } else {
        const credential = await signInWithEmailAndPassword(
          firebaseAuth,
          email.trim(),
          password,
        );
        const name = normalizeAccountName(
          credential.user.displayName || email.trim().split("@")[0],
        ).slice(0, 40);
        const savedUsername = await updateOrCreateProfile(
          credential.user,
          isValidAccountName(name) ? name : "Member",
          credential.user.photoURL,
        );
        setUsername(savedUsername);
        onClose();
      }
    } catch (authError) {
      setError(describeFirebaseError(authError));
    } finally {
      setBusy(false);
    }
  }

  async function signInWithGoogle() {
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const credential = await signInWithPopup(firebaseAuth, googleProvider);
      const name = normalizeAccountName(
        credential.user.displayName || credential.user.email?.split("@")[0] || "",
      ).slice(0, 40);
      if (!isValidAccountName(name))
        throw new Error("Could not create a display name from your Google profile.");
      const savedUsername = await updateOrCreateProfile(credential.user, name, credential.user.photoURL);
      if (!credential.user.displayName)
        await updateProfile(credential.user, { displayName: name });
      setUsername(savedUsername);
      onClose();
    } catch (authError) {
      setError(describeFirebaseError(authError));
    } finally {
      setBusy(false);
    }
  }

  async function resetPassword() {
    setError("");
    setNotice("");
    if (!email.trim()) {
      setError("Enter your email address first.");
      return;
    }
    setBusy(true);
    try {
      await sendPasswordResetEmail(firebaseAuth, email.trim());
      setNotice("If an account exists for that email, a password reset link has been sent.");
    } catch (resetError) {
      if (resetError?.code === "auth/user-not-found")
        setNotice("If an account exists for that email, a password reset link has been sent.");
      else setError(describeFirebaseError(resetError));
    } finally {
      setBusy(false);
    }
  }

  async function updateAccountProfile(event) {
    event.preventDefault();
    const name = normalizeAccountName(displayName);
    const photoError = getProfilePhotoError(photo);
    if (!isValidAccountName(name)) {
      setError("Enter a name between 2 and 40 characters.");
      return;
    }
    if (photoError) {
      setError(photoError);
      return;
    }
    if (photo && !firebaseStorage) {
      setError("Firebase Storage is not configured. Add VITE_FIREBASE_STORAGE_BUCKET or remove the photo.");
      return;
    }
    setError("");
    setNotice("");
    setBusy(true);
    try {
      const savedUsername = await persistUserProfile(user, name, photo, username);
      setPhoto(null);
      setEditingProfile(false);
      setNotice(`Profile updated. Your username is @${savedUsername}.`);
    } catch (profileError) {
      setError(`The profile could not be updated: ${describeFirebaseError(profileError)}`);
    } finally {
      setBusy(false);
    }
  }

  async function logOut() {
    setError("");
    setBusy(true);
    try {
      await signOut(firebaseAuth);
      setMode("signin");
      setPassword("");
    } catch (signOutError) {
      setError(describeFirebaseError(signOutError));
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      className="account-dialog"
      ref={dialogRef}
      aria-labelledby="account-dialog-title"
      onCancel={onClose}
      onClick={(event) => {
        if (event.target === dialogRef.current) onClose();
      }}
    >
      <div className="account-dialog-heading">
        <div className="account-heading-brand">
          <CircleUserRound size={20} />
          <span>YOUR MEETING ACCOUNT</span>
        </div>
        <button className="m-icon" type="button" aria-label="Close account" onClick={onClose}>
          <X size={19} />
        </button>
      </div>
      {!firebaseConfigured ? (
        <section className="account-setup-message">
          <ShieldCheck size={28} />
          <h2 id="account-dialog-title">Connect your Firebase project</h2>
          <p>
            Account sign-in is ready in the app, but Firebase Web App settings
            are not configured yet. Add the VITE_FIREBASE_* values from Firebase
            Console to the local environment, enable Email/Password and Google
            sign-in, and create Firestore and Storage.
          </p>
          <code>See the Firebase setup section in README.md</code>
        </section>
      ) : user ? (
        <section className="account-profile">
          <h2 id="account-dialog-title">Your account</h2>
          {!editingProfile ? (
            <>
              <div className="account-profile-summary">
                {user.photoURL ? (
                  <img src={user.photoURL} alt="" referrerPolicy="no-referrer" />
                ) : (
                  <span className="account-avatar-fallback">
                    <UserRound size={26} />
                  </span>
                )}
                <span>
                  <strong>{user.displayName || "Add your name"}</strong>
                  <small>{user.email}</small>
                  <small>{profileUsername ? `@${profileUsername}` : "Creating username…"}</small>
                  {user.email && (
                    <small className={user.emailVerified ? "account-verified" : "account-unverified"}>
                      {user.emailVerified ? <Check size={12} /> : <Mail size={12} />}
                      {user.emailVerified ? "Email verified" : "Email not verified"}
                    </small>
                  )}
                </span>
              </div>
              <button
                className="account-secondary-button"
                type="button"
                onClick={() => {
                  setDisplayName(user.displayName || "");
                  setUsername(profileUsername);
                  setEditingProfile(true);
                }}
              >
                Edit profile
              </button>
              {!user.emailVerified && user.email && (
                <button
                  className="account-link-button"
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    setError("");
                    setNotice("");
                    try {
                      await sendEmailVerification(user);
                      setNotice("A new verification email has been sent.");
                    } catch (verificationError) {
                      setError(describeFirebaseError(verificationError));
                    } finally {
                      setBusy(false);
                    }
                  }}
                >
                  Resend verification email
                </button>
              )}
              <button className="account-logout-button" type="button" disabled={busy} onClick={logOut}>
                {busy ? <LoaderCircle className="spin" size={16} /> : <LogOut size={16} />}
                Sign out
              </button>
            </>
          ) : (
            <form className="account-form" onSubmit={updateAccountProfile}>
              <label htmlFor="account-edit-name">Display name</label>
              <input
                id="account-edit-name"
                autoComplete="name"
                maxLength={40}
                required
                value={displayName}
                onChange={(event) => setDisplayName(event.target.value)}
              />
              <label htmlFor="account-edit-username">Username <span>3–24 · letters, numbers, . or _</span></label>
              <input
                id="account-edit-username"
                autoComplete="username"
                minLength={3}
                maxLength={24}
                pattern="[A-Za-z0-9][A-Za-z0-9._]{1,22}[A-Za-z0-9]"
                required
                value={username}
                onChange={(event) => setUsername(event.target.value.toLowerCase().replace(/^@/, ""))}
                placeholder="your.name"
              />
              <label htmlFor="account-edit-photo">Profile photo <span>OPTIONAL · MAX 5 MB</span></label>
              <input
                ref={photoInputRef}
                id="account-edit-photo"
                type="file"
                accept="image/jpeg,image/png,image/webp,image/gif"
                onChange={selectPhoto}
              />
              {photo && <small className="account-selected-file">{photo.name}</small>}
              <div className="account-form-actions">
                <button className="account-secondary-button" type="button" onClick={() => {
                  setUsername(profileUsername);
                  setEditingProfile(false);
                }}>
                  <ArrowLeft size={15} /> Cancel
                </button>
                <button className="account-primary-button" type="submit" disabled={busy}>
                  {busy ? <LoaderCircle className="spin" size={16} /> : <Check size={16} />}
                  Save changes
                </button>
              </div>
            </form>
          )}
        </section>
      ) : (
        <section className="account-auth">
          <h2 id="account-dialog-title">
            {mode === "signup" ? "Create your account" : "Welcome back"}
          </h2>
          <p className="account-auth-description">
            {mode === "signup"
              ? "Use your email or Google account to get started."
              : "Sign in to your Meeting account."}
          </p>
          <button
            className="account-google-button"
            type="button"
            disabled={busy}
            onClick={signInWithGoogle}
          >
            <GoogleMark />
            Continue with Google
          </button>
          <div className="account-or-divider"><span>OR CONTINUE WITH EMAIL</span></div>
          <form className="account-form" onSubmit={submitEmail}>
            {mode === "signup" && (
              <>
                <label htmlFor="account-name">Display name</label>
                <input
                  id="account-name"
                  autoComplete="name"
                  maxLength={40}
                  minLength={2}
                  required
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Your name"
                />
                <label htmlFor="account-photo">Profile photo <span>OPTIONAL · MAX 5 MB</span></label>
                <input
                  ref={photoInputRef}
                  id="account-photo"
                  type="file"
                  accept="image/jpeg,image/png,image/webp,image/gif"
                  onChange={selectPhoto}
                />
                {photo && (
                  <small className="account-selected-file">
                    <ImagePlus size={13} /> {photo.name}
                  </small>
                )}
              </>
            )}
            <label htmlFor="account-email">Email</label>
            <input
              id="account-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
            />
            <label htmlFor="account-password">Password</label>
            <input
              id="account-password"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              minLength={6}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 6 characters"
            />
            {mode === "signin" && (
              <button
                className="account-link-button account-reset-button"
                type="button"
                disabled={busy}
                onClick={resetPassword}
              >
                Forgot password?
              </button>
            )}
            <button className="account-primary-button" type="submit" disabled={busy}>
              {busy ? (
                <LoaderCircle className="spin" size={16} />
              ) : mode === "signup" ? (
                <UserRound size={16} />
              ) : (
                <LogIn size={16} />
              )}
              {mode === "signup" ? "Create account" : "Sign in"}
            </button>
          </form>
          <p className="account-switch-mode">
            {mode === "signup" ? "Already have an account?" : "New to Meeting?"}
            <button
              type="button"
              disabled={busy}
              onClick={() => setMode(mode === "signup" ? "signin" : "signup")}
            >
              {mode === "signup" ? "Sign in" : "Create account"}
            </button>
          </p>
        </section>
      )}
      {error && <p className="account-feedback is-error" role="alert">{error}</p>}
      {notice && <p className="account-feedback is-notice" role="status">{notice}</p>}
    </dialog>
  );
}

function GoogleMark() {
  return (
    <svg aria-hidden="true" viewBox="0 0 48 48" width="18" height="18">
      <path fill="#4285f4" d="M43.6 24.5c0-1.4-.1-2.8-.4-4.1H24v7.8h11a9.4 9.4 0 0 1-4.1 6.2v5h6.7c3.9-3.6 6-8.8 6-14.9Z" />
      <path fill="#34a853" d="M24 44c5.5 0 10.1-1.8 13.5-4.8l-6.7-5c-1.8 1.2-4 2-6.8 2-5.2 0-9.7-3.5-11.3-8.2H5.8v5.2A20 20 0 0 0 24 44Z" />
      <path fill="#fbbc05" d="M12.7 28a12 12 0 0 1 0-7.7v-5.2H5.8a20 20 0 0 0 0 18.1l6.9-5.2Z" />
      <path fill="#ea4335" d="M24 12c3 0 5.7 1 7.8 3l5.8-5.8A19.5 19.5 0 0 0 24 4 20 20 0 0 0 5.8 15.1l6.9 5.2C14.3 15.5 18.8 12 24 12Z" />
    </svg>
  );
}
