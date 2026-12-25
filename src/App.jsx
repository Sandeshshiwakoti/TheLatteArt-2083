import { useEffect, useRef, useState } from "react";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDocs,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  createUserWithEmailAndPassword,
  deleteUser,
  getAuth,
  onAuthStateChanged,
  sendPasswordResetEmail,
  signInAnonymously,
  signInWithEmailAndPassword,
  signOut,
} from "firebase/auth";
import { deleteApp, initializeApp } from "firebase/app";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowDownRight,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Bell,
  BellRing,
  Check,
  ChefHat,
  ChevronDown,
  CircleAlert,
  Clock3,
  Coffee,
  Download,
  Eye,
  EyeOff,
  LayoutDashboard,
  LogOut,
  Menu as MenuIcon,
  Minus,
  Plus,
  QrCode,
  ShoppingBag,
  Store,
  Trash2,
  Users,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { auth, db, firebaseConfig, firebaseReady } from "./firebase";
import { cafeMenuItems, menuCategories } from "./menuCatalog";
import { menuImageForItem } from "./menuImages";

const currency = new Intl.NumberFormat("en-NP", {
  maximumFractionDigits: 0,
});
const roles = ["manager", "waiter", "kitchen"];
const categories = menuCategories;
const maxTableNumber = 30;
const defaultTableIds = Array.from({ length: maxTableNumber }, (_, index) => `Table${index + 1}`);
const kitchenSections = ["Kitchen", "Bar1", "Bar2"];
const bar2Categories = new Set([
  "smoothie",
  "refresher",
  "shake",
  "mocktails",
  "soft drink",
  "lassi",
  "bubble tea",
  "espresso based coffee",
  "blended ice coffee",
  "fresh juice",
]);
const activeTableIds = (tables) => tables
  .filter((table) => table.active !== false)
  .map((table) => table.id)
  .sort((a, b) => Number(a.replace("Table", "")) - Number(b.replace("Table", "")));
const previewMenuItems = cafeMenuItems.map((item, index) => ({
  ...item,
  id: `preview-${index}`,
  sortOrder: index,
  available: true,
}));
const money = (amount = 0) => `रु ${currency.format(Number(amount) || 0)}`;
const tableLabel = (value) => String(value || "Unknown table").replace(/^Table(\d+)$/i, "Table $1");
const kitchenStationForItem = (item) => {
  const category = item.category
    || cafeMenuItems.find((menuItem) => menuItem.name === item.name)?.category
    || "";
  const normalizedCategory = category.toLowerCase();
  if (normalizedCategory === "tea" || normalizedCategory === "hookah") return "Bar1";
  return bar2Categories.has(normalizedCategory) ? "Bar2" : "Kitchen";
};
const dateLabel = (value) => {
  const date = value?.toDate ? value.toDate() : value ? new Date(value) : null;
  return date && !Number.isNaN(date.valueOf())
    ? date.toLocaleString("en-NP", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })
    : "Just now";
};
const queryTable = new URLSearchParams(window.location.search).get("table");
const validTableId = /^Table([1-9]|1[0-9]|2[0-9]|30)$/.test(queryTable || "") ? queryTable : "";
let alertAudioContext;

async function playAlertTone(kind) {
  const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
  if (!AudioContextConstructor) throw new Error("This browser does not support sound alerts.");
  if (!alertAudioContext) alertAudioContext = new AudioContextConstructor();
  if (alertAudioContext.state !== "running") await alertAudioContext.resume();
  const tones = {
    enabled: [[880, 0], [1047, 0.12]],
    itemAdded: [[784, 0], [988, 0.1]],
    newOrder: [[659, 0], [880, 0.12], [1047, 0.24]],
    ready: [[523, 0], [659, 0.15], [784, 0.3], [1047, 0.45]],
  };
  const now = alertAudioContext.currentTime;
  (tones[kind] || tones.newOrder).forEach(([frequency, delay]) => {
    const oscillator = alertAudioContext.createOscillator();
    const volume = alertAudioContext.createGain();
    const start = now + delay;
    oscillator.frequency.value = frequency;
    oscillator.type = "sine";
    volume.gain.setValueAtTime(0.0001, start);
    volume.gain.exponentialRampToValueAtTime(0.26, start + 0.02);
    volume.gain.exponentialRampToValueAtTime(0.0001, start + 0.32);
    oscillator.connect(volume);
    volume.connect(alertAudioContext.destination);
    oscillator.start(start);
    oscillator.stop(start + 0.33);
  });
}

function speakMessage(message) {
  if (!window.speechSynthesis || !window.SpeechSynthesisUtterance) return false;
  try {
    window.speechSynthesis.cancel();
    const utterance = new window.SpeechSynthesisUtterance(message);
    utterance.lang = "en-US";
    utterance.rate = 1;
    window.speechSynthesis.speak(utterance);
    return true;
  } catch {
    return false;
  }
}

async function displayStaffNotification(title, body, tag) {
  if (typeof window.Notification === "undefined" || window.Notification.permission !== "granted") return;
  const options = {
    body,
    icon: "/pwa-icons/icon-192.png",
    badge: "/pwa-icons/icon-192.png",
    tag: `latte-${tag}`,
  };
  if ("serviceWorker" in navigator) {
    const registration = await navigator.serviceWorker.ready;
    await registration.showNotification(title, options);
    return;
  }
  const notification = new window.Notification(title, options);
  notification.onclick = () => {
    window.focus();
    notification.close();
  };
}

function useCollection(path, enabled = true, filter = null) {
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const filterKey = filter ? JSON.stringify(filter) : "";
  useEffect(() => {
    if (!enabled) {
      setRows([]);
      setError("");
      setLoading(false);
      return undefined;
    }
    setLoading(true);
    const source = collection(db, path);
    const activeFilter = filterKey ? JSON.parse(filterKey) : null;
    const target = activeFilter
      ? query(source, where(activeFilter.field, activeFilter.operator || "==", activeFilter.value))
      : source;
    return onSnapshot(
      target,
      { includeMetadataChanges: true },
      (snapshot) => {
        setRows(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })));
        setError("");
        if (!snapshot.metadata.fromCache) setLoading(false);
      },
      (reason) => {
        setError(reason.message);
        setLoading(false);
      },
    );
  }, [path, enabled, filterKey]);
  return [rows, error, loading];
}

function kitchenItemStatus(orderStatus, item) {
  if (item.kitchenStatus) return item.kitchenStatus;
  if (orderStatus === "ready") return "ready";
  if (orderStatus === "accepted") return "accepted";
  if (orderStatus === "sent_to_kitchen") return "sent_to_kitchen";
  return "pending_waiter";
}

function orderProgressStatus(orderStatus, items) {
  if (orderStatus !== "accepted" || !items.length) return orderStatus;
  const readyCount = items.filter((item) => item.kitchenStatus === "ready").length;
  if (readyCount === items.length) return "ready";
  return readyCount ? "partially_ready" : orderStatus;
}

function useOrderItems(orders) {
  const [itemsByOrder, setItemsByOrder] = useState({});
  const [loadedOrderIds, setLoadedOrderIds] = useState([]);
  const [error, setError] = useState("");
  const orderIds = orders.map((order) => order.id).sort().join(",");

  useEffect(() => {
    const ids = orderIds ? orderIds.split(",") : [];
    setItemsByOrder({});
    setLoadedOrderIds([]);
    setError("");
    if (!ids.length) return undefined;
    const markLoaded = (orderId) => {
      setLoadedOrderIds((current) => current.includes(orderId) ? current : [...current, orderId]);
    };
    const unsubscribers = ids.map((orderId) => onSnapshot(
      collection(db, "orders", orderId, "items"),
      (snapshot) => {
        setItemsByOrder((current) => ({
          ...current,
          [orderId]: snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() })),
        }));
        markLoaded(orderId);
        setError("");
      },
      (reason) => {
        setError(reason.message);
        markLoaded(orderId);
      },
    ));
    return () => unsubscribers.forEach((unsubscribe) => unsubscribe());
  }, [orderIds]);

  const loading = orders.some((order) => !loadedOrderIds.includes(order.id));
  return [
    orders.map((order) => {
      const workflowStatus = order.status;
      const items = (itemsByOrder[order.id] || []).map((item) => ({
        ...item,
        kitchenStatus: kitchenItemStatus(workflowStatus, item),
      }));
      return {
        ...order,
        workflowStatus,
        status: orderProgressStatus(workflowStatus, items),
        items,
        total: items.reduce((sum, item) => sum + item.price * item.quantity, 0),
      };
    }),
    error,
    loading,
  ];
}

export default function App() {
  const [user, setUser] = useState(null);
  const [staffPromptDeadline, setStaffPromptDeadline] = useState(0);
  const [profile, setProfile] = useState(null);
  const [profileLoading, setProfileLoading] = useState(true);
  const [profileError, setProfileError] = useState("");
  const [loginOpen, setLoginOpen] = useState(false);
  const [staffPage, setStaffPage] = useState("Overview");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [appInstalled, setAppInstalled] = useState(false);
  const [installError, setInstallError] = useState("");
  const [serviceWorkerError, setServiceWorkerError] = useState("");

  useEffect(() => {
    const checkInstalled = () => setAppInstalled(
      window.matchMedia("(display-mode: standalone)").matches
      || navigator.standalone === true,
    );
    const captureInstallPrompt = (event) => {
      event.preventDefault();
      setInstallPrompt(event);
    };
    const handleAppInstalled = () => {
      setInstallPrompt(null);
      setAppInstalled(true);
    };
    checkInstalled();
    window.addEventListener("beforeinstallprompt", captureInstallPrompt);
    window.addEventListener("appinstalled", handleAppInstalled);
    return () => {
      window.removeEventListener("beforeinstallprompt", captureInstallPrompt);
      window.removeEventListener("appinstalled", handleAppInstalled);
    };
  }, []);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return undefined;
    let active = true;
    navigator.serviceWorker.register("/sw.js")
      .then(() => {
        if (active) setServiceWorkerError("");
      })
      .catch((reason) => {
        if (active) setServiceWorkerError(`Couldn't prepare app notifications: ${reason.message}`);
      });
    return () => {
      active = false;
    };
  }, []);

  const installApp = async () => {
    if (!installPrompt) return;
    setInstallError("");
    try {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      setInstallPrompt(null);
      if (choice.outcome === "accepted") setAppInstalled(true);
    } catch (reason) {
      setInstallError(`Couldn't open the install prompt: ${reason.message}`);
    }
  };

  useEffect(() => {
    if (!firebaseReady) return undefined;
    return onAuthStateChanged(auth, async (currentUser) => {
      setUser(currentUser);
      setStaffPromptDeadline(currentUser && !currentUser.isAnonymous ? Date.now() + 30000 : 0);
      if (!currentUser) {
        try {
          await signInAnonymously(auth);
        } catch (reason) {
          setProfileError(reason.message);
          setProfileLoading(false);
        }
      }
    });
  }, []);

  useEffect(() => {
    if (!user || user.isAnonymous) {
      setProfile(null);
      setProfileLoading(false);
      return undefined;
    }
    setProfileLoading(true);
    return onSnapshot(
      doc(db, "profiles", user.uid),
      (snapshot) => {
        setProfile(snapshot.exists() ? { id: snapshot.id, ...snapshot.data() } : null);
        setProfileError("");
        setProfileLoading(false);
      },
      (reason) => {
        setProfileError(reason.message);
        setProfileLoading(false);
      },
    );
  }, [user]);

  if (!firebaseReady) return <FirebaseSetup />;
  const canRenderQrMenu = Boolean(validTableId && (!user || user.isAnonymous));
  if (!user && !profileLoading && !validTableId) {
    return <AuthFailure error={profileError} onRetry={() => {
      setProfileError("");
      setProfileLoading(true);
      signInAnonymously(auth).catch((reason) => {
        setProfileError(reason.message);
        setProfileLoading(false);
      });
    }} />;
  }
  if ((!user || profileLoading) && !canRenderQrMenu) {
    return (
      <div className="loading-screen" role="status" aria-live="polite">
        <CoffeePourAnimation />
        <h1>The Latte Art is opening...</h1>
        <span>Fresh coffee and a warm welcome are on their way.</span>
      </div>
    );
  }
  const staff = Boolean(profile?.active && roles.includes(profile.role));
  const canShowStaff = Boolean(user && !user.isAnonymous && staff);

  const leaveStaff = async () => {
    await signOut(auth);
    setProfile(null);
    setLoginOpen(false);
  };

  return (
    <div className="app-shell">
      <header className="topbar">
        <button className="brand-lockup" onClick={() => { setLoginOpen(false); setStaffPage("Overview"); }} aria-label="Go to cafe menu">
          <img className="brand-logo" src="/menu-images/latte-logo.webp" alt="" />
          <span className="brand-words"><strong>The Latte Art</strong><small>Books &amp; Bakes</small></span>
        </button>
        <div className="topbar-right">
          <span className="open-indicator"><i /> Serving Damak <span>·</span> Coffee &amp; good stories</span>
          {canShowStaff ? (
            <div className="staff-top-actions">
              <span className="signed-in"><span className="avatar">{(profile.name || "S").slice(0, 1).toUpperCase()}</span>{profile.name || profile.role}</span>
              <button className="icon-button" onClick={leaveStaff} aria-label="Sign out"><LogOut size={17} /></button>
            </div>
          ) : validTableId ? null : (
            <button className="staff-link" onClick={() => setLoginOpen(true)}><LayoutDashboard size={16} /> Staff sign in <ArrowRight size={14} /></button>
          )}
        </div>
      </header>

      {canShowStaff ? (
        <StaffWorkspace
          user={user}
          profile={profile}
          alertPromptDeadline={staffPromptDeadline}
          page={staffPage}
          setPage={setStaffPage}
          mobileNavOpen={mobileNavOpen}
          setMobileNavOpen={setMobileNavOpen}
          installAvailable={Boolean(installPrompt)}
          appInstalled={appInstalled}
          installError={installError}
          serviceWorkerError={serviceWorkerError}
          onInstallApp={installApp}
        />
      ) : user && !user.isAnonymous ? (
        <AccessNotice error={profileError} onBack={leaveStaff} onSignOut={leaveStaff} />
      ) : loginOpen ? (
        <StaffLogin
          error={profileError}
          onBack={() => setLoginOpen(false)}
          onLogin={async (email, password) => {
            setProfileError("");
            try {
              await signInWithEmailAndPassword(auth, email, password);
              setLoginOpen(false);
            } catch (reason) {
              setProfileError(reason.message);
              throw reason;
            }
          }}
        />
      ) : (
        <CustomerMenu user={user} authError={!user && !profileLoading ? profileError : ""} />
      )}
      <footer className="site-footer">
        <span>Made for slow mornings &amp; good stories.</span>
        <span><Store size={13} /> Damak-6, Jhapa, Koshi, Nepal</span>
      </footer>
    </div>
  );
}

function FirebaseSetup() {
  return (
    <main className="setup-screen">
      <span className="brand-mark"><Coffee size={24} /></span>
      <p className="eyebrow">THE LATTE ART · BOOKS &amp; BAKES</p>
      <h1>A little setup before<br />the first pour.</h1>
      <p className="setup-copy">Add your Firebase web app settings to <code>.env.local</code>, then start the app again. See the setup guide for Authentication, Firestore, and Functions.</p>
      <a className="button button-dark" href="https://firebase.google.com/docs/web/setup" target="_blank" rel="noreferrer">Firebase setup guide <ArrowRight size={16} /></a>
    </main>
  );
}

function AccessNotice({ error, onBack, onSignOut }) {
  return (
    <main className="auth-page">
      <button className="back-link" onClick={onBack}><ArrowLeft size={15} /> Back to the menu</button>
      <div className="auth-card">
        <span className="auth-icon"><CircleAlert size={20} /></span>
        <p className="eyebrow">STAFF ACCESS</p>
        <h1>No staff role assigned</h1>
        <p className="muted">This account is signed in, but it does not have an active cafe staff profile. Ask your manager to add or reactivate your profile.</p>
        {error && <ErrorBanner message={error} />}
        <button className="button button-dark full-button" onClick={onSignOut}>Sign out <LogOut size={15} /></button>
      </div>
    </main>
  );
}

function AuthFailure({ error, onRetry }) {
  return (
    <main className="auth-page">
      <div className="auth-card">
        <CoffeePourAnimation />
        <p className="eyebrow">A LITTLE CONNECTION TROUBLE</p>
        <h1>The Latte Art is opening...</h1>
        <p className="muted">We're having trouble connecting to the cafe. Check the connection and try again.</p>
        {error && <ErrorBanner message={error} />}
        <button className="button button-dark full-button" onClick={onRetry}>Try again <ArrowRight size={15} /></button>
      </div>
    </main>
  );
}

function CoffeePourAnimation() {
  return (
    <span className="coffee-pour" aria-hidden="true">
      <span className="coffee-steam steam-one" />
      <span className="coffee-steam steam-two" />
      <span className="coffee-steam steam-three" />
      <span className="coffee-cup-handle" />
      <span className="coffee-cup"><span className="coffee-fill" /></span>
    </span>
  );
}

function StaffLogin({ onBack, onLogin, error }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState("");
  const [resetMessage, setResetMessage] = useState("");
  const submit = async (event) => {
    event.preventDefault();
    setBusy(true);
    setLocalError("");
    try {
      await onLogin(email.trim(), password);
    } catch (reason) {
      setLocalError(reason.message);
    } finally {
      setBusy(false);
    }
  };
  const resetPassword = async () => {
    setLocalError("");
    setResetMessage("");
    if (!email.trim()) {
      setLocalError("Enter your staff email address first.");
      return;
    }
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setResetMessage("Password reset instructions are on their way to your inbox.");
    } catch (reason) {
      setLocalError(reason.message);
    }
  };
  return (
    <main className="auth-page">
      <button className="back-link" onClick={onBack}><ArrowLeft size={15} /> Back to the menu</button>
      <div className="auth-card">
        <span className="auth-icon"><Coffee size={21} /></span>
        <p className="eyebrow">TEAM ACCESS</p>
        <h1>Welcome back.</h1>
        <p className="muted">Sign in to your cafe workspace.</p>
        <form onSubmit={submit} className="form-stack">
          <label>Email address<input type="email" autoComplete="username" required value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@thelatteart.com" /></label>
          <label>Password<span className="password-wrap"><input type={showPassword ? "text" : "password"} autoComplete="current-password" required value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" /><button type="button" className="password-toggle" onClick={() => setShowPassword(!showPassword)} aria-label={showPassword ? "Hide password" : "Show password"}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></span></label>
          {(localError || error) && <ErrorBanner message={localError || error} />}
          {resetMessage && <div className="notice-banner"><Check size={15} />{resetMessage}</div>}
          <button type="button" className="reset-link" onClick={resetPassword}>Forgot your password?</button>
          <button className="button button-dark full-button" disabled={busy}>{busy ? "Signing in..." : "Sign in"} <ArrowRight size={16} /></button>
        </form>
        <p className="auth-footnote">Staff accounts are created by your cafe manager. Reset your password here anytime.</p>
      </div>
    </main>
  );
}

function CustomerMenu({ user, authError = "" }) {
  const [liveItems, menuError, menuLoading] = useCollection("menu");
  const [tables, tablesError, tablesLoading] = useCollection("tables");
  const [orders, orderError] = useCustomerOrders(user);
  const [ordersWithItems, orderItemsError] = useOrderItems(orders);
  const [category, setCategory] = useState("All");
  const [cart, setCart] = useState({});
  const [name, setName] = useState("");
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState("");
  const [checkoutError, setCheckoutError] = useState("");
  const [cartOpen, setCartOpen] = useState(false);
  const [addedItemFeedback, setAddedItemFeedback] = useState(null);
  const feedbackTimer = useRef(null);
  const feedbackSequence = useRef(0);
  const useMenuPreview = !liveItems.length && (menuLoading || Boolean(menuError));
  const items = useMenuPreview ? previewMenuItems : liveItems;
  const table = tables.find((entry) => entry.id === validTableId && entry.active);
  const canOrder = Boolean(user?.isAnonymous && table && !tablesLoading && !tablesError && !menuLoading && !menuError);

  useEffect(() => {
    if (!validTableId || !user?.isAnonymous) return;
    const visitKey = `latte-visit-${user.uid}-${validTableId}`;
    if (sessionStorage.getItem(visitKey)) return;
    sessionStorage.setItem(visitKey, "pending");
    addDoc(collection(db, "visits"), {
      customerUid: user.uid,
      tableId: validTableId,
      createdAt: serverTimestamp(),
    })
      .then(() => sessionStorage.setItem(visitKey, "1"))
      .catch((reason) => {
        sessionStorage.removeItem(visitKey);
        setNotice(reason.message);
      });
  }, [user]);

  const availableItems = items.filter((item) => item.available !== false);
  const filteredItems = category === "All"
    ? availableItems
    : availableItems.filter((item) => item.category === category);
  filteredItems.sort((a, b) => (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER)
    || a.name.localeCompare(b.name));
  const menuFilters = ["All", ...new Set([
    ...categories.slice(1).filter((entry) => availableItems.some((item) => item.category === entry)),
    ...availableItems.map((item) => item.category).filter((entry) => entry && !categories.includes(entry)),
  ])];
  const cartItems = items.filter((item) => cart[item.id] > 0);
  const count = Object.values(cart).reduce((sum, quantity) => sum + quantity, 0);
  const total = cartItems.reduce((sum, item) => sum + (Number(item.price) || 0) * cart[item.id], 0);
  const adjust = (id, amount) => setCart((current) => {
    const quantity = (current[id] || 0) + amount;
    if (quantity > 20 || (amount > 0 && !current[id] && Object.keys(current).length >= 18)) return current;
    const next = { ...current };
    if (quantity <= 0) delete next[id];
    else next[id] = quantity;
    return next;
  });
  const addItem = (item) => {
    adjust(item.id, 1);
    setAddedItemFeedback({ id: ++feedbackSequence.current, name: item.name });
    if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current);
    feedbackTimer.current = window.setTimeout(() => setAddedItemFeedback(null), 1900);
    if (!speakMessage("Item Added")) {
      playAlertTone("itemAdded").catch((reason) => setNotice(`Sound unavailable: ${reason.message}`));
    }
  };
  useEffect(() => () => {
    if (feedbackTimer.current) window.clearTimeout(feedbackTimer.current);
  }, []);
  const submitOrder = async (event) => {
    event.preventDefault();
    setSending(true);
    setCheckoutError("");
    let soundError = "";
    try {
      try {
        await playAlertTone("itemAdded");
      } catch (reason) {
        soundError = ` Checkout sound unavailable: ${reason.message}`;
      }
      const orderRef = doc(collection(db, "orders"));
      const firstItemRef = doc(collection(db, "orders", orderRef.id, "items"));
      const batch = writeBatch(db);
      batch.set(orderRef, {
        customerUid: user.uid,
        customerName: name.trim() || "Guest",
        tableId: validTableId,
        firstItemId: firstItemRef.id,
        status: "pending_waiter",
        remark: "",
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      cartItems.forEach((item, index) => {
        const itemRef = index === 0
          ? firstItemRef
          : doc(collection(db, "orders", orderRef.id, "items"));
        const orderItem = {
          itemId: item.id,
          name: item.name,
          price: Number(item.price),
          quantity: cart[item.id],
        };
        if (item.category) orderItem.category = item.category;
        batch.set(itemRef, orderItem);
      });
      await batch.commit();
      setCart({});
      setName("");
      setNotice(`Order sent to your waiter. We’ll keep you posted right here.${soundError}`);
      setCartOpen(false);
    } catch (reason) {
      setCheckoutError(reason.message);
    } finally {
      setSending(false);
    }
  };
  return (
    <main className={`customer-page ${validTableId ? "qr-customer-page" : ""}`}>
      {addedItemFeedback && (
        <div key={addedItemFeedback.id} className="item-added-toast" role="status" aria-live="polite">
          <Check size={34} />
          <strong>Item Added</strong>
          <span>{addedItemFeedback.name}</span>
        </div>
      )}
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow"><span className="hero-eyebrow-dot" /> YOUR NEIGHBOURHOOD HIDEAWAY</p>
          <h1>Good coffee.<br /><em>Great chapters.</em></h1>
          <p className="hero-description">A little corner of Damak for slow sips, warm bakes, and one-more-chapter kind of days.</p>
          <div className="hero-meta"><span><Coffee size={15} /> Thoughtfully brewed</span><i /><span><BookOpen size={15} /> Stories to stay for</span></div>
        </div>
        <div className="hero-art" aria-label="Illustration of coffee and fresh pastries">
          <div className="hero-orbit orbit-one" /><div className="hero-orbit orbit-two" />
          <div className="art-sun" />
          <div className="art-leaf leaf-one" /><div className="art-leaf leaf-two" />
          <div className="art-book"><span>THE<br />SLOW<br />MORNING</span><i /></div>
          <div className="art-cup"><div className="cup-foam">☼</div><div className="cup-saucer" /></div>
          <div className="art-cookie cookie-one" /><div className="art-cookie cookie-two" />
          <span className="art-note">made with<br />a little love</span>
        </div>
        <div className="hero-bottom"><span>EST. WITH LOVE IN DAMAK</span><span>SCROLL FOR THE GOOD STUFF <ArrowDownRight size={14} /></span></div>
      </section>

      <section className="menu-section" id="menu">
        <div className="section-heading">
          <div><p className="eyebrow">SOMETHING FOR EVERY MOOD</p><h2>Menu &amp; prices</h2></div>
          <p className="section-aside">Made fresh, poured with care.<br />All prices shown in रु.</p>
        </div>
        {validTableId && (
          <div className={`table-banner ${!tablesLoading && !tablesError && !table ? "table-banner-warning" : ""}`}>
            <span className="table-banner-icon"><QrCode size={17} /></span>
            <span>{tablesLoading ? <>Checking <strong>{tableLabel(validTableId)}</strong>…</> : tablesError ? <>We couldn’t confirm <strong>{tableLabel(validTableId)}</strong>. Please ask a team member.</> : table ? <>You’re at <strong>{tableLabel(table.name || table.id)}</strong> — order from your seat.</> : <>Table <strong>{tableLabel(validTableId)}</strong> is unavailable. Please ask a team member.</>}</span>
            <span className="table-banner-tag">{tablesLoading ? "CHECKING" : tablesError ? "CHECK" : table ? "TABLE QR" : "PLEASE CHECK"}</span>
          </div>
        )}
        {notice && <div className="notice-banner"><Check size={17} /><span>{notice}</span><button onClick={() => setNotice("")} aria-label="Dismiss"><X size={15} /></button></div>}
        {authError && <ErrorBanner message={`Ordering sign-in is unavailable: ${authError}`} />}
        {validTableId && (useMenuPreview || menuLoading || (!user && !authError)) && (
          <div className="menu-sync-note" role="status">
            {useMenuPreview || menuLoading
              ? "Showing the menu while we check the latest prices and availability. Ordering will be ready when the live menu connects."
              : "The menu is ready to browse while secure ordering connects."}
          </div>
        )}
        {menuError && <ErrorBanner message={`Couldn't load the menu: ${menuError}`} />}
        {tablesError && <ErrorBanner message={`Couldn't check table availability: ${tablesError}`} />}
        {orderError && <ErrorBanner message={`Couldn't load order updates: ${orderError}`} />}
        {orderItemsError && <ErrorBanner message={`Couldn't load order items: ${orderItemsError}`} />}
        <div className="menu-toolbar">
          <div className="category-select-wrap">
            <select
              className="category-select"
              aria-label="Choose a category"
              value={category === "All" ? "" : category}
              onChange={(event) => setCategory(event.target.value || "All")}
            >
              <option value="" disabled>Choose a category</option>
              <option value="All">All items</option>
              {menuFilters.filter((entry) => entry !== "All").map((entry) => <option key={entry} value={entry}>{entry}</option>)}
            </select>
          </div>
          {canOrder && <button className="cart-button" onClick={() => setCartOpen(true)}><ShoppingBag size={16} /> Your order <span>{count}</span></button>}
        </div>
        {filteredItems.length ? (
          <div className="menu-grid">
            {filteredItems.map((item, index) => (
              <article className="menu-card" key={item.id}>
                <div className="menu-card-art"><img src={menuImageForItem(item)} alt={item.name} loading="lazy" decoding="async" /></div>
                <div className="menu-card-body">
                  <div className="menu-item-heading"><div><span className="menu-item-category">{item.category || "Fresh today"}</span><h3>{item.name}</h3></div><div className="menu-item-price"><span>PRICE</span><strong>{money(item.price)}</strong></div></div>
                  {item.description && <p className="menu-item-description">{item.description}</p>}
                  {canOrder && <button className="add-item-button" onClick={() => addItem(item)} disabled={cart[item.id] >= 20 || (!cart[item.id] && Object.keys(cart).length >= 18)} aria-label={`Add ${item.name} to order`}><Plus size={16} /> Add to order</button>}
                </div>
              </article>
            ))}
          </div>
        ) : !menuError ? (
          <div className="empty-menu"><span className="empty-icon"><Coffee size={22} /></span><h3>A fresh page awaits.</h3><p>Our team is getting the menu ready. Please check back soon.</p></div>
        ) : null}
      </section>

      {ordersWithItems.slice(0, 3).length > 0 && (
        <section className="order-updates">
          <div className="section-heading compact-heading"><div><p className="eyebrow">FROM OUR KITCHEN TO YOU</p><h2>Your order updates</h2></div></div>
          <div className="updates-grid">{ordersWithItems.slice(0, 3).map((order) => <OrderUpdate key={order.id} order={order} />)}</div>
        </section>
      )}

      {cartOpen && <CartDrawer
        cartItems={cartItems} cart={cart} total={total} name={name} setName={setName}
        adjust={adjust} onClose={() => setCartOpen(false)} onSubmit={submitOrder}
        sending={sending} error={checkoutError} tableId={validTableId}
      />}
    </main>
  );
}

function useCustomerOrders(user) {
  const [orders, setOrders] = useState([]);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!user?.uid) return undefined;
    return onSnapshot(
      query(collection(db, "orders"), where("customerUid", "==", user.uid)),
      (snapshot) => {
        setOrders(snapshot.docs.map((entry) => ({ id: entry.id, ...entry.data() }))
          .sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt)));
        setError("");
      },
      (reason) => setError(reason.message),
    );
  }, [user?.uid]);
  return [orders, error];
}

function timestamp(value) {
  return value?.toMillis ? value.toMillis() : value ? new Date(value).valueOf() : 0;
}

const statusCopy = {
  pending_waiter: ["Waiting for your waiter", "waiting"],
  sent_to_kitchen: ["Sent to the kitchen", "working"],
  accepted: ["Being made with care", "working"],
  partially_ready: ["Some items are ready", "ready"],
  ready: ["Ready for you", "ready"],
  cancelled: ["Order cancelled", "cancelled"],
};

function OrderUpdate({ order }) {
  const delivered = isOrderDelivered(order);
  const [label, tone] = delivered
    ? ["Delivered to your table", "delivered"]
    : statusCopy[order.status] || ["Order update", "waiting"];
  return (
    <article className={`update-card update-${tone}`}>
      <div className="update-top"><span>ORDER · {order.id.slice(-5).toUpperCase()}</span><span>{dateLabel(order.createdAt)}</span></div>
      <div className="update-main" role="status" aria-live="polite"><span className={`status-dot ${tone}`} /><div><strong>{label}</strong><small>{(order.items || []).map((item) => {
        const itemLabel = item.delivered
          ? "delivered"
          : item.kitchenStatus === "ready"
            ? "ready for delivery"
            : item.kitchenStatus === "accepted"
              ? "being prepared"
              : item.kitchenStatus === "sent_to_kitchen"
                ? "in the kitchen queue"
                : "waiting for your waiter";
        return `${item.quantity} × ${item.name} · ${itemLabel}`;
      }).join(" · ")}</small></div><b>{money(order.total)}</b></div>
      {order.remark && <p className="kitchen-remark"><ChefHat size={14} /> Kitchen note: {order.remark}</p>}
    </article>
  );
}

function isOrderDelivered(order) {
  return Array.isArray(order.items) && order.items.length > 0
    && order.items.every((item) => item.delivered === true);
}

function CartDrawer({ cartItems, cart, total, name, setName, adjust, onClose, onSubmit, sending, error, tableId }) {
  return (
    <div className="drawer-scrim" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <aside className="cart-drawer" aria-label="Your order">
        <div className="drawer-header"><div><p className="eyebrow">YOUR LITTLE ORDER</p><h2>Your bag <span>{tableLabel(tableId)}</span></h2></div><button className="icon-button" onClick={onClose} aria-label="Close cart"><X size={19} /></button></div>
        {!cartItems.length ? <div className="cart-empty"><ShoppingBag size={23} /><p>Your bag is taking a little breather.</p></div> : (
          <>
            <div className="cart-lines">{cartItems.map((item) => <div className="cart-line" key={item.id}><div><strong>{item.name}</strong><small>{money(item.price)} each</small></div><div className="quantity-control"><button onClick={() => adjust(item.id, -1)} aria-label={`Remove one ${item.name}`}><Minus size={13} /></button><span>{cart[item.id]}</span><button onClick={() => adjust(item.id, 1)} disabled={cart[item.id] >= 20} aria-label={`Add one ${item.name}`}><Plus size={13} /></button></div><b>{money(item.price * cart[item.id])}</b></div>)}</div>
            <form onSubmit={onSubmit} className="checkout-form">
              <label>Your name <span className="optional">(optional)</span><input value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="What should we call you?" /></label>
              <div className="cart-total"><span>Total</span><strong>{money(total)}</strong></div>
              <section className="bank-payment-panel" aria-label="Fonepay payment QR">
                <div className="bank-payment-heading"><span className="eyebrow">PAYMENT OPTION</span><strong>Scan to pay with Fonepay</strong></div>
                <img src="/menu-images/Latte.png" alt="The Latte Art Fonepay bank payment QR code" width="1845" height="2953" loading="lazy" />
                <p>Use your bank or wallet app. Payment is not verified automatically; please confirm it with staff.</p>
                <a className="button button-outline" href="/menu-images/Latte.png" download="The-Latte-Art-Fonepay-QR.png"><Download size={16} /> Download payment QR</a>
              </section>
              <p className="checkout-note">Your waiter will confirm the order before it reaches the kitchen. Up to 18 different items, 20 of each.</p>
              {error && <ErrorBanner message={error} />}
              <button className="button button-dark full-button" disabled={sending || !cartItems.length}>{sending ? "Sending your order..." : "Place order"} <ArrowRight size={16} /></button>
            </form>
          </>
        )}
      </aside>
    </div>
  );
}

function StaffWorkspace({
  user,
  profile,
  alertPromptDeadline,
  page,
  setPage,
  mobileNavOpen,
  setMobileNavOpen,
  installAvailable,
  appInstalled,
  installError,
  serviceWorkerError,
  onInstallApp,
}) {
  const role = profile.role;
  const assignedTableIds = Array.isArray(profile.assignedTableIds) ? profile.assignedTableIds : null;
  const waiterOrderFilter = role === "waiter" && assignedTableIds
    ? { field: "tableId", operator: "in", value: assignedTableIds }
    : null;
  const ordersEnabled = role !== "waiter" || assignedTableIds === null || assignedTableIds.length > 0;
  const [orders, ordersError, ordersLoading] = useCollection("orders", ordersEnabled, waiterOrderFilter);
  const [ordersWithItems, orderItemsError, orderItemsLoading] = useOrderItems(orders);
  const [items, menuError] = useCollection("menu", role === "manager");
  const [tables, tablesError] = useCollection("tables", role === "manager");
  const [profiles, profilesError] = useCollection("profiles", role === "manager");
  const [visits, visitsError] = useCollection("visits", role === "manager");
  const [alertsEnabled, setAlertsEnabled] = useState(false);
  const [showAlertControls, setShowAlertControls] = useState(false);
  const [alertSetupError, setAlertSetupError] = useState("");
  const [staffAlert, setStaffAlert] = useState(null);
  const [installGuideOpen, setInstallGuideOpen] = useState(false);
  const priorOrderStatuses = useRef(new Map());
  const priorItemStatuses = useRef(new Map());
  const orderSnapshotInitialized = useRef(false);
  const staffAlertTimer = useRef(null);
  const staffAlertSequence = useRef(0);
  useEffect(() => {
    const remaining = alertPromptDeadline - Date.now();
    setShowAlertControls(remaining > 0);
    if (remaining <= 0) return undefined;
    const timerId = window.setTimeout(() => setShowAlertControls(false), remaining);
    return () => window.clearTimeout(timerId);
  }, [alertPromptDeadline]);
  const pages = role === "manager"
    ? ["Overview", "Orders", "Menu", "Team", "Tables"]
    : role === "waiter" ? ["Orders"] : ["Kitchen"];
  const activePage = pages.includes(page) ? page : pages[0];
  const selectPage = (next) => {
    setPage(next);
    setMobileNavOpen(false);
  };
  const enableAlerts = async () => {
    setAlertSetupError("");
    const soundRequest = playAlertTone("enabled");
    const registrationRequest = "serviceWorker" in navigator
      ? navigator.serviceWorker.register("/sw.js")
      : Promise.resolve(null);
    let permissionRequest = Promise.resolve("unsupported");
    let permissionError = "";
    try {
      if (typeof window.Notification !== "undefined"
        && typeof window.Notification.requestPermission === "function") {
        permissionRequest = window.Notification.permission === "default"
          ? window.Notification.requestPermission()
          : Promise.resolve(window.Notification.permission);
      }
    } catch (reason) {
      permissionError = `Browser notification permission failed: ${reason.message}`;
    }
    let soundError = "";
    let permission = "unsupported";
    let registrationError = "";
    try {
      await soundRequest;
    } catch (reason) {
      soundError = reason.message;
    }
    try {
      await registrationRequest;
    } catch (reason) {
      registrationError = `Notification setup failed: ${reason.message}`;
    }
    try {
      permission = await permissionRequest;
    } catch (reason) {
      permissionError = `Browser notification permission failed: ${reason.message}`;
    }
    setAlertsEnabled(!soundError || permission === "granted");
    const issues = [];
    if (soundError) issues.push(`Sound unavailable: ${soundError}`);
    if (permission === "denied") issues.push("Browser notifications are blocked; allow them in this site's browser settings.");
    if (permission === "unsupported") issues.push("This browser does not support system notifications; in-app alerts and sound remain available while open.");
    if (permissionError) issues.push(permissionError);
    if (registrationError) issues.push(registrationError);
    setAlertSetupError(issues.join(" "));
  };
  const alertStaff = (order, event, item = null) => {
    const tableName = tableLabel(order.tableId);
    const alert = event === "ready"
      ? {
          title: item ? `${tableName} item ready` : `${tableName} order ready`,
          body: item
            ? `${item.name} from ${tableName} is ready for delivery.`
            : `The kitchen marked the order from ${tableName} ready.`,
          sound: "ready",
          speech: `${tableName}, ${item ? `${item.name} is` : "order is"} ready for delivery.`,
        }
      : event === "cancelled"
        ? {
            title: `${tableName} order cancelled`,
            body: order.remark || `The order from ${tableName} was cancelled.`,
            sound: "newOrder",
          }
        : role === "waiter"
          ? {
              title: "New customer order",
              body: `A new order from ${tableName} is waiting for you.`,
              sound: "newOrder",
            }
          : role === "kitchen"
            ? {
                title: `New order for ${tableName}`,
                body: `The waiter sent an order from ${tableName} to the kitchen.`,
                sound: "newOrder",
              }
            : {
                title: "New customer order",
                body: `A new order from ${tableName} is waiting for the team.`,
                sound: "newOrder",
              };
    const alertId = ++staffAlertSequence.current;
    setStaffAlert({ id: alertId, ...alert });
    if (staffAlertTimer.current) window.clearTimeout(staffAlertTimer.current);
    staffAlertTimer.current = window.setTimeout(() => setStaffAlert(null), 6500);
    if (!alertsEnabled) return;
    playAlertTone(alert.sound).catch((reason) => setAlertSetupError(`Sound alert failed: ${reason.message}`));
    if (alert.speech && role === "waiter") speakMessage(alert.speech);
    if (event === "ready" && role === "waiter" && typeof navigator.vibrate === "function") {
      navigator.vibrate([180, 90, 180, 90, 320]);
    }
    displayStaffNotification(alert.title, alert.body, `${order.id}-${event}`)
      .catch((reason) => setAlertSetupError(`Browser notification failed: ${reason.message}`));
  };
  useEffect(() => {
    if (ordersLoading || orderItemsLoading) return;
    if (!orderSnapshotInitialized.current) {
      priorOrderStatuses.current = new Map(ordersWithItems.map((order) => [order.id, order.status]));
      priorItemStatuses.current = new Map(ordersWithItems.flatMap((order) => (
        order.items.map((item) => [`${order.id}:${item.id}`, item.kitchenStatus])
      )));
      orderSnapshotInitialized.current = true;
      return;
    }
    for (const order of ordersWithItems) {
      const previousStatus = priorOrderStatuses.current.get(order.id);
      const isNewOrder = previousStatus === undefined;
      if (role === "waiter" && previousStatus === undefined && order.status === "pending_waiter") {
        alertStaff(order, "new");
      } else if (role === "kitchen" && previousStatus !== "sent_to_kitchen" && order.status === "sent_to_kitchen") {
        alertStaff(order, "new");
      } else if (role === "waiter" && previousStatus !== "cancelled" && order.status === "cancelled") {
        alertStaff(order, "cancelled");
      } else if (role === "manager" && previousStatus === undefined && order.status === "pending_waiter") {
        alertStaff(order, "new");
      } else if (role === "manager" && previousStatus !== "cancelled" && order.status === "cancelled") {
        alertStaff(order, "cancelled");
      }
      for (const item of order.items) {
        const itemKey = `${order.id}:${item.id}`;
        const previousItemStatus = priorItemStatuses.current.get(itemKey);
        if (!isNewOrder && role === "waiter"
          && previousItemStatus !== "ready" && item.kitchenStatus === "ready") {
          alertStaff(order, "ready", item);
        }
        priorItemStatuses.current.set(itemKey, item.kitchenStatus);
      }
      priorOrderStatuses.current.set(order.id, order.status);
    }
  }, [ordersWithItems, ordersLoading, orderItemsLoading, role, alertsEnabled]);
  useEffect(() => () => {
    if (staffAlertTimer.current) window.clearTimeout(staffAlertTimer.current);
  }, []);

  return (
    <div className="workspace">
      {staffAlert && (
        <div key={staffAlert.id} className="staff-alert-toast" role="alert" aria-live="assertive">
          <BellRing size={30} />
          <span><strong>{staffAlert.title}</strong><small>{staffAlert.body}</small></span>
        </div>
      )}
      <aside className={`sidebar ${mobileNavOpen ? "sidebar-open" : ""}`}>
        <div className="sidebar-label">YOUR WORKSPACE</div>
        <nav className="sidebar-nav">
          {pages.map((entry) => {
            const Icon = entry === "Overview" ? LayoutDashboard : entry === "Orders" ? ShoppingBag : entry === "Kitchen" ? ChefHat : entry === "Menu" ? Coffee : entry === "Team" ? Users : QrCode;
            return <button key={entry} onClick={() => selectPage(entry)} className={activePage === entry ? "sidebar-item selected" : "sidebar-item"}><Icon size={17} strokeWidth={1.8} /><span>{entry}</span>{entry === "Orders" && orders.filter((order) => order.status === "pending_waiter").length > 0 && <b>{orders.filter((order) => order.status === "pending_waiter").length}</b>}</button>;
          })}
        </nav>
        <div className="sidebar-bottom">
          <div className="sidebar-profile"><span className="avatar">{(profile.name || "S").slice(0, 1).toUpperCase()}</span><span><strong>{profile.name || "Team member"}</strong><small>{role}</small></span><ChevronDown size={15} /></div>
          <div className="sidebar-cafe"><span className="cafe-mini-mark"><Coffee size={15} /></span><span>The Latte Art<br /><small>Damak, Nepal</small></span></div>
        </div>
      </aside>
      <main className="workspace-main">
        <div className="workspace-mobile-head">
          <button className="icon-button" onClick={() => setMobileNavOpen(!mobileNavOpen)} aria-label="Toggle navigation"><MenuIcon size={20} /></button>
          <strong>{activePage}</strong><span className="role-pill">{role}</span>
        </div>
        {showAlertControls && <section className="staff-alert-controls" aria-label="App installation and notifications">
          <div className="staff-alert-copy">
            <strong>Alerts on this device</strong>
            <span>Enable this on every manager, waiter, and kitchen device.</span>
          </div>
          <div className="staff-alert-actions">
            <button type="button" className="staff-alert-button" onClick={enableAlerts} disabled={alertsEnabled}>
              {alertsEnabled ? <BellRing size={18} /> : <Bell size={18} />}
              {alertsEnabled ? "Alerts enabled" : "Enable notifications & sound"}
            </button>
            <button
              type="button"
              className="staff-install-button"
              disabled={appInstalled}
              onClick={() => {
                if (installAvailable) onInstallApp();
                else setInstallGuideOpen((open) => !open);
              }}
            >
              <Download size={18} />
              {appInstalled ? "App installed" : installAvailable ? "Install app" : "Install instructions"}
            </button>
          </div>
          <details className="staff-install-guide" open={installGuideOpen}>
            <summary onClick={(event) => {
              event.preventDefault();
              setInstallGuideOpen((open) => !open);
            }}>Phone setup steps</summary>
            <p><strong>iPhone/iPad:</strong> open this page in Safari, tap Share, then <strong>Add to Home Screen</strong>. Open the installed app and enable notifications here.</p>
            <p><strong>Android:</strong> tap <strong>Install app</strong>. If there is no install prompt, open Chrome’s menu and choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.</p>
          </details>
          <p className="staff-alert-limit">Installing adds an app icon; it does not keep the app running after you close it. On Firebase Spark, order alerts work only while this app is open and connected.</p>
          {installError && <p role="alert">{installError}</p>}
          {serviceWorkerError && <p role="alert">{serviceWorkerError}</p>}
          {alertSetupError && <p role="alert">{alertSetupError}</p>}
        </section>}
        {role === "manager" && activePage === "Overview" && <ManagerDashboard orders={ordersWithItems} visits={visits} items={items} profiles={profiles} errors={[ordersError, orderItemsError, visitsError, menuError, profilesError]} />}
        {(activePage === "Orders" || activePage === "Kitchen") && <OrderBoard role={role} profile={profile} orders={ordersWithItems} error={[ordersError, orderItemsError].filter(Boolean).join(" ")} loading={ordersLoading || orderItemsLoading} noAssignedTables={role === "waiter" && assignedTableIds?.length === 0} />}
        {role === "manager" && activePage === "Menu" && <MenuManager items={items} error={menuError} />}
        {role === "manager" && activePage === "Team" && <TeamManager profiles={profiles} currentUserId={user.uid} tables={tables} error={profilesError} />}
        {role === "manager" && activePage === "Tables" && <TablesManager tables={tables} error={tablesError} />}
      </main>
    </div>
  );
}

function ManagerDashboard({ orders, visits, items, profiles, errors }) {
  const [period, setPeriod] = useState("7 days");
  const [clearDialogOpen, setClearDialogOpen] = useState(false);
  const [clearPhrase, setClearPhrase] = useState("");
  const [clearBusy, setClearBusy] = useState(false);
  const [clearError, setClearError] = useState("");
  const [clearMessage, setClearMessage] = useState("");
  const days = period === "7 days" ? 7 : 30;
  const start = Date.now() - days * 86400000;
  const periodOrders = orders.filter((order) => timestamp(order.createdAt) >= start);
  const paidOrders = periodOrders.filter((order) => order.status !== "cancelled");
  const sales = paidOrders.reduce((sum, order) => sum + (Number(order.total) || 0), 0);
  const periodVisits = visits.filter((visit) => timestamp(visit.createdAt) >= start);
  const average = paidOrders.length ? sales / paidOrders.length : 0;
  const tableActivity = new Map();
  for (const visit of periodVisits) {
    const row = tableActivity.get(visit.tableId) || { tableId: visit.tableId, visits: 0, spend: 0 };
    row.visits += 1;
    tableActivity.set(visit.tableId, row);
  }
  for (const order of paidOrders) {
    const row = tableActivity.get(order.tableId) || { tableId: order.tableId, visits: 0, spend: 0 };
    row.spend += Number(order.total) || 0;
    tableActivity.set(order.tableId, row);
  }
  const topTables = [...tableActivity.values()]
    .sort((a, b) => b.visits - a.visits || b.spend - a.spend)
    .slice(0, 3);
  const chartData = Array.from({ length: 7 }, (_, index) => {
    const day = new Date(Date.now() - (6 - index) * 86400000);
    const key = day.toDateString();
    return {
      label: day.toLocaleDateString("en", { weekday: "short" }),
      value: orders.filter((order) => order.status !== "cancelled" && new Date(timestamp(order.createdAt)).toDateString() === key)
        .reduce((sum, order) => sum + (Number(order.total) || 0), 0),
    };
  });
  const maxSales = Math.max(...chartData.map((entry) => entry.value), 1);
  const recent = [...orders].sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt)).slice(0, 5);
  const exportCsv = () => {
    const rows = [["Order ID", "Date", "Table", "Customer", "Status", "Total (रु)"]];
    for (const order of periodOrders) rows.push([order.id, dateLabel(order.createdAt), order.tableId, order.customerName || "Guest", order.status, order.total]);
    const csv = rows.map((row) => row.map((field) => `"${String(field ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    link.download = `latte-art-orders-${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(link.href);
  };
  const clearHistory = async (event) => {
    event.preventDefault();
    if (clearPhrase !== "CLEAR HISTORY" || clearBusy) return;
    setClearBusy(true);
    setClearError("");
    setClearMessage("");
    let removedItems = 0;
    let removedOrders = 0;
    let removedVisits = 0;
    const deleteReferences = async (references, onDeleted) => {
      for (let offset = 0; offset < references.length; offset += 400) {
        const chunk = references.slice(offset, offset + 400);
        const batch = writeBatch(db);
        chunk.forEach((reference) => batch.delete(reference));
        await batch.commit();
        onDeleted(chunk.length);
      }
    };
    try {
      const [orderSnapshot, visitSnapshot] = await Promise.all([
        getDocs(collection(db, "orders")),
        getDocs(collection(db, "visits")),
      ]);
      const orderDocs = orderSnapshot.docs;
      for (let offset = 0; offset < orderDocs.length; offset += 50) {
        const orderChunk = orderDocs.slice(offset, offset + 50);
        const itemSnapshots = await Promise.all(orderChunk.map((order) => (
          getDocs(collection(db, "orders", order.id, "items"))
        )));
        const itemReferences = itemSnapshots.flatMap((snapshot) => snapshot.docs.map((item) => item.ref));
        await deleteReferences(itemReferences, (count) => { removedItems += count; });
        await deleteReferences(orderChunk.map((order) => order.ref), (count) => { removedOrders += count; });
      }
      await deleteReferences(visitSnapshot.docs.map((visit) => visit.ref), (count) => { removedVisits += count; });
      setClearMessage(`Cleared ${removedOrders} orders, ${removedItems} order items, and ${removedVisits} customer visits.`);
      setClearDialogOpen(false);
      setClearPhrase("");
    } catch (reason) {
      setClearError(`Could not finish clearing history. ${removedOrders} orders, ${removedItems} order items, and ${removedVisits} visits were deleted before the error: ${reason.message}`);
    } finally {
      setClearBusy(false);
    }
  };
  return (
    <div className="dashboard-page">
      <div className="workspace-heading"><div><p className="eyebrow">{new Date().toLocaleDateString("en", { weekday: "long", month: "long", day: "numeric" }).toUpperCase()} · AT A GLANCE</p><h1>A good day to grow.</h1><p className="muted">Here’s how things are brewing at The Latte Art.</p></div><div className="dashboard-controls"><label className="select-wrap"><select value={period} onChange={(event) => setPeriod(event.target.value)}><option>7 days</option><option>30 days</option></select><ChevronDown size={14} /></label><button className="button button-outline" onClick={exportCsv}><Download size={15} /> Export CSV</button><button className="button button-danger" onClick={() => { setClearDialogOpen(true); setClearError(""); setClearMessage(""); }}><Trash2 size={15} /> Clear history</button></div></div>
      {clearMessage && <div className="notice-banner"><Check size={16} />{clearMessage}<button type="button" onClick={() => setClearMessage("")} aria-label="Dismiss"><X size={14} /></button></div>}
      {errors.filter(Boolean).map((error) => <ErrorBanner key={error} message={error} />)}
      <div className="metric-grid">
        <MetricCard label="Total sales" value={money(sales)} change={`${period} · all non-cancelled`} icon={<Coffee size={17} />} trend="+12.8%" />
        <MetricCard label="Orders placed" value={paidOrders.length} change={`${orders.length} total orders`} icon={<ShoppingBag size={17} />} trend="Live" />
        <MetricCard label="Table visits" value={periodVisits.length} change={`${period} · QR check-ins`} icon={<Users size={17} />} trend="Live" />
        <MetricCard label="Avg. spend / order" value={money(average)} change={`${items.length} menu items · ${profiles.filter((person) => person.active).length} active staff`} icon={<ArrowUpRight size={17} />} trend={paidOrders.length ? "Tracked" : "Awaiting orders"} />
      </div>
      <div className="analytics-grid">
        <section className="panel sales-panel"><div className="panel-heading"><div><p className="eyebrow">SALES OVER TIME</p><h2>A week in the cafe</h2></div><span className="live-tag"><i /> LIVE</span></div><div className="chart-total">{money(chartData.reduce((sum, day) => sum + day.value, 0))}<span>this week</span></div><div className="bar-chart" aria-label="Sales by day this week">{chartData.map((entry, index) => <div className="bar-column" key={entry.label}><span className="bar-value">{entry.value > 0 ? money(entry.value) : ""}</span><div className={`bar-track ${index === 6 ? "today" : ""}`}><div className="bar-fill" style={{ height: `${Math.max(entry.value / maxSales * 100, entry.value ? 8 : 0)}%` }} /></div><small>{entry.label}</small></div>)}</div></section>
        <section className="panel insight-panel"><div className="panel-heading"><div><p className="eyebrow">YOUR CAFE, IN NUMBERS</p><h2>The little details</h2></div><span className="insight-spark">✳</span></div><div className="insight-stat"><div><span>Menu items available</span><strong>{items.filter((item) => item.available !== false).length}<small> / {items.length} items</small></strong></div><Coffee size={18} /></div><div className="insight-stat"><div><span>Active team members</span><strong>{profiles.filter((person) => person.active).length}</strong></div><Users size={18} /></div><div className="insight-stat"><div><span>Visits this period</span><strong>{periodVisits.length}</strong></div><QrCode size={18} /></div><div className="table-performance"><div className="table-performance-heading"><strong>Table activity</strong><span>visits · spend</span></div>{topTables.length ? topTables.map((table) => <div className="table-performance-row" key={table.tableId}><strong>{table.tableId}</strong><span>{table.visits} visits</span><b>{money(table.spend)}</b></div>) : <p>No table activity in this period yet.</p>}</div><p className="insight-footnote">An order counts toward sales until it’s cancelled.</p></section>
      </div>
      <section className="panel recent-panel"><div className="panel-heading"><div><p className="eyebrow">FRESH FROM THE FLOOR</p><h2>Recent orders</h2></div><span className="muted small-text">{orders.length} orders total</span></div><OrderTable orders={recent} compact /></section>
      {clearDialogOpen && <div className="modal-scrim"><form className="modal-card clear-history-dialog" onSubmit={clearHistory} role="dialog" aria-modal="true" aria-labelledby="clear-history-title"><button type="button" className="modal-close icon-button" disabled={clearBusy} onClick={() => { setClearDialogOpen(false); setClearPhrase(""); }} aria-label="Close"><X size={18} /></button><p className="eyebrow">MANAGER ACTION</p><h2 id="clear-history-title">Clear all history?</h2><p className="muted">This permanently deletes every order, its item records, and customer visit history—including active orders. The menu, staff accounts, and tables will stay. This cannot be undone.</p><label>Type <strong>CLEAR HISTORY</strong> to confirm<input autoComplete="off" autoFocus disabled={clearBusy} value={clearPhrase} onChange={(event) => setClearPhrase(event.target.value)} /></label>{clearError && <ErrorBanner message={clearError} />}<div className="modal-actions"><button type="button" className="button button-outline" disabled={clearBusy} onClick={() => { setClearDialogOpen(false); setClearPhrase(""); }}>Keep history</button><button className="button button-danger" disabled={clearPhrase !== "CLEAR HISTORY" || clearBusy}>{clearBusy ? "Clearing history..." : "Delete all history"} <Trash2 size={15} /></button></div></form></div>}
    </div>
  );
}

function MetricCard({ label, value, change, icon, trend }) {
  return <article className="metric-card"><div className="metric-top"><span>{label}</span><i>{icon}</i></div><strong>{value}</strong><div className="metric-bottom"><span>{change}</span><b><ArrowUpRight size={12} /> {trend}</b></div></article>;
}

function OrderBoard({ role, profile, orders, error, loading, noAssignedTables }) {
  const [filter, setFilter] = useState("Active");
  const [busyId, setBusyId] = useState("");
  const [busyItemId, setBusyItemId] = useState("");
  const [cancelOrder, setCancelOrder] = useState(null);
  const [remark, setRemark] = useState("");
  const [actionError, setActionError] = useState("");
  const [clock, setClock] = useState(Date.now());
  const kitchen = role === "kitchen";
  const kitchenSection = kitchenSections.includes(profile.kitchenSection) ? profile.kitchenSection : "Kitchen";
  const hasAcceptedOrders = kitchen && orders.some((order) => order.workflowStatus === "accepted" && order.status === "accepted");
  useEffect(() => {
    if (!hasAcceptedOrders) return undefined;
    const timerId = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(timerId);
  }, [hasAcceptedOrders]);
  const statusList = kitchen
    ? ["sent_to_kitchen", "accepted", "partially_ready", "ready", "cancelled"]
    : ["pending_waiter", "sent_to_kitchen", "accepted", "partially_ready", "ready", "cancelled"];
  const filters = kitchen ? ["Active", "ready", "cancelled", "All"] : ["Active", "To deliver", "Delivered", "All"];
  const matchesFilter = (order) => {
    if (filter === "All") return true;
    if (filter === "Active") return order.status !== "cancelled" && (kitchen ? order.status !== "ready" : !isOrderDelivered(order));
    if (filter === "To deliver") return order.items.some((item) => item.kitchenStatus === "ready" && item.delivered !== true);
    if (filter === "Delivered") return isOrderDelivered(order);
    return order.status === filter;
  };
  const filtered = orders.filter((order) => statusList.includes(order.status) && matchesFilter(order))
    .filter((order) => !kitchen || order.items.some((item) => kitchenStationForItem(item) === kitchenSection))
    .sort((a, b) => timestamp(b.createdAt) - timestamp(a.createdAt));
  const setStatus = async (order, status, extra = {}) => {
    setBusyId(order.id);
    setActionError("");
    try {
      await updateDoc(doc(db, "orders", order.id), { status, ...extra, updatedAt: serverTimestamp() });
      setCancelOrder(null);
      setRemark("");
    } catch (reason) {
      setActionError(reason.message);
    } finally {
      setBusyId("");
    }
  };
  const markItemDelivered = async (order, item) => {
    const key = `${order.id}:${item.id}`;
    setBusyItemId(key);
    setActionError("");
    try {
      const itemRef = doc(db, "orders", order.id, "items", item.id);
      await runTransaction(db, async (transaction) => {
        const itemSnapshot = await transaction.get(itemRef);
        if (!itemSnapshot.exists()) throw new Error("This order item no longer exists.");
        const itemData = itemSnapshot.data();
        if (itemData.delivered === true) return;
        if (itemData.kitchenStatus !== "ready") {
          const orderSnapshot = await transaction.get(doc(db, "orders", order.id));
          if (orderSnapshot.data()?.status !== "ready") {
            throw new Error("This item is not ready for delivery yet.");
          }
        }
        transaction.update(itemRef, {
          delivered: true,
          deliveredAt: serverTimestamp(),
        });
      });
    } catch (reason) {
      const deploymentHint = reason.code === "permission-denied"
        ? " Confirm the current Firestore rules are deployed and this account has an active waiter or manager role."
        : "";
      setActionError(`Couldn't mark ${item.name} delivered: ${reason.message}${deploymentHint}`);
    } finally {
      setBusyItemId("");
    }
  };
  const markItemReady = async (order, item) => {
    const key = `${order.id}:${item.id}`;
    setBusyItemId(key);
    setActionError("");
    try {
      const itemRef = doc(db, "orders", order.id, "items", item.id);
      await runTransaction(db, async (transaction) => {
        const itemSnapshot = await transaction.get(itemRef);
        if (!itemSnapshot.exists()) throw new Error("This order item no longer exists.");
        const itemData = itemSnapshot.data();
        if (itemData.kitchenStatus === "ready") return;
        if (itemData.kitchenStatus && itemData.kitchenStatus !== "accepted") {
          throw new Error("Accept the order before marking its items ready.");
        }
        transaction.update(itemRef, {
          kitchenStatus: "ready",
          readyAt: serverTimestamp(),
        });
      });
    } catch (reason) {
      setActionError(`Couldn't mark ${item.name} ready: ${reason.message}`);
    } finally {
      setBusyItemId("");
    }
  };
  return (
    <div className="board-page">
      <div className="workspace-heading"><div><p className="eyebrow">{kitchen ? "THE HEART OF THE CAFE" : "THE FLOOR, AT A GLANCE"}</p><h1>{kitchen ? "Kitchen queue." : "Orders &amp; tables."}</h1><p className="muted">{kitchen ? "Every good thing starts here." : "Make every table feel at home."}</p></div><span className="live-tag"><i /> LIVE ORDERS</span></div>
      {error && <ErrorBanner message={error} />}{actionError && <ErrorBanner message={actionError} />}
      {kitchen && <div className="kitchen-station-filters" aria-label="Kitchen section"><span className="kitchen-section-badge">{kitchenSection}</span><span>Showing items assigned to this section.</span></div>}
      <div className="board-filters">{filters.map((item) => <button key={item} onClick={() => setFilter(item)} className={filter === item ? "category-tab active" : "category-tab"}>{item === "All" ? "All orders" : item[0].toUpperCase() + item.slice(1)}</button>)}<span className="board-count">{loading ? "Loading orders..." : `${filtered.length} ${filtered.length === 1 ? "order" : "orders"}`}</span></div>
      {noAssignedTables ? (
        <div className="empty-state"><span className="empty-icon"><UtensilsCrossed size={22} /></span><h3>No tables assigned yet.</h3><p>Ask your manager to assign one or more tables to your waiter account.</p></div>
      ) : loading ? (
        <div className="board-loading" role="status" aria-live="polite"><CoffeePourAnimation /><span>Gathering the latest orders...</span></div>
      ) : filtered.length ? (
        <div className="order-cards">
          {filtered.map((order) => {
            const visibleItems = kitchen
              ? order.items.filter((item) => kitchenStationForItem(item) === kitchenSection)
              : order.items;
            return (
              <article className="order-card" key={order.id}>
                <div className="order-card-head"><div><span className="order-number">ORDER · {order.id.slice(-5).toUpperCase()}</span><span className="order-time"><Clock3 size={13} /> {dateLabel(order.createdAt)}</span></div><span className={`order-status-pill status-${order.status}`}>{(statusCopy[order.status]?.[0] || order.status).replace("your ", "")}</span></div>
                <div className="order-card-meta"><strong><UtensilsCrossed size={16} /> {tableLabel(order.tableId)}</strong><span>{order.customerName || "Guest"}</span><b>{money(order.total)}</b></div>
                <div className="order-card-items">
                  {visibleItems.map((item, index) => {
                    const itemKey = `${order.id}:${item.id}`;
                    const readyForDelivery = item.kitchenStatus === "ready";
                    const deliveryClass = !kitchen && readyForDelivery
                      ? item.delivered ? "delivery-complete" : "delivery-pending"
                      : "";
                    return (
                      <div className={`order-card-item ${deliveryClass}`} key={`${item.itemId}-${index}`}>
                        <span className="order-line-name"><b>{item.quantity} ×</b> {item.name}</span>
                        <span className="order-line-rate">{money(item.price)} each</span>
                        <strong className="order-line-total">{money(item.price * item.quantity)}</strong>
                        {kitchen && order.workflowStatus === "accepted" && (readyForDelivery
                          ? <span className="item-prep-status"><Check size={15} /> Ready for waiter</span>
                          : <button type="button" className="item-ready-button" disabled={busyItemId === itemKey} onClick={() => markItemReady(order, item)}>{busyItemId === itemKey ? "Saving..." : "Mark ready"} <Check size={16} /></button>)}
                        {!kitchen && readyForDelivery && <>
                          <span className={`item-delivery-state ${item.delivered ? "delivered" : "waiting"}`}>{item.delivered ? <Check size={15} /> : <Clock3 size={15} />}{item.delivered ? "Delivered" : "Waiting for delivery"}</span>
                          {!item.delivered && <button type="button" className="item-delivery-button" aria-label={`Mark ${item.name} delivered for ${tableLabel(order.tableId)}`} disabled={busyItemId === itemKey} onClick={() => markItemDelivered(order, item)}>{busyItemId === itemKey ? "Saving..." : "Mark delivered"} <Check size={16} /></button>}
                        </>}
                      </div>
                    );
                  })}
                </div>
                {order.remark && <p className="kitchen-remark"><ChefHat size={14} /> {order.remark}</p>}
                <div className="order-actions">
                  {!kitchen && order.workflowStatus === "pending_waiter" && <button className="button button-dark" disabled={busyId === order.id} onClick={() => setStatus(order, "sent_to_kitchen")}>Confirm &amp; send to kitchen <ArrowRight size={15} /></button>}
                  {kitchen && order.workflowStatus === "sent_to_kitchen" && <button className="button button-dark" disabled={busyId === order.id} onClick={() => setStatus(order, "accepted")}><Check size={15} /> Accept order</button>}
                  {kitchen && order.workflowStatus === "sent_to_kitchen" && <button className="button button-danger" disabled={busyId === order.id} onClick={() => { setCancelOrder(order); setRemark(""); }}>Can't make this <X size={14} /></button>}
                  {kitchen && order.workflowStatus === "accepted" && order.status === "accepted" && timestamp(order.acceptedAt || order.updatedAt) + 120000 > clock && <button className="button button-danger" disabled={busyId === order.id} onClick={() => { setCancelOrder(order); setRemark(""); }}>Cancel · {Math.ceil((timestamp(order.acceptedAt || order.updatedAt) + 120000 - clock) / 1000)}s left <X size={14} /></button>}
                  {busyId === order.id && <span className="saving-indicator">Saving...</span>}
                </div>
              </article>
            );
          })}
        </div>
      ) : <div className="empty-state"><span className="empty-icon">{kitchen ? <ChefHat size={22} /> : <ShoppingBag size={22} />}</span><h3>{filter === "Active" ? "All caught up." : "Nothing on this list."}</h3><p>{filter === "To deliver" ? "No ready items are waiting to be delivered." : filter === "Delivered" ? "No orders have been fully delivered yet." : kitchen ? "New waiter-confirmed orders will land here." : "New orders from the tables will appear here."}</p></div>}
      {cancelOrder && <div className="modal-scrim"><form className="modal-card" onSubmit={(event) => { event.preventDefault(); if (!remark.trim()) return; setStatus(cancelOrder, "cancelled", { remark: remark.trim() }); }}><button type="button" className="modal-close icon-button" onClick={() => setCancelOrder(null)} aria-label="Close"><X size={18} /></button><p className="eyebrow">ORDER · {cancelOrder.id.slice(-5).toUpperCase()}</p><h2>Let them know what happened.</h2><p className="muted">This note will be shared with the customer, waiter, and manager right away.</p><label>Kitchen remark<textarea autoFocus required maxLength={250} value={remark} onChange={(event) => setRemark(event.target.value)} placeholder="e.g. Sorry, we're out of oat milk today." /></label><div className="modal-actions"><button type="button" className="button button-outline" onClick={() => setCancelOrder(null)}>Keep order</button><button className="button button-danger" disabled={!remark.trim() || Boolean(busyId)}>Cancel order <X size={14} /></button></div></form></div>}
    </div>
  );
}

function OrderTable({ orders, compact = false }) {
  if (!orders.length) return <div className="table-empty">No orders just yet. Your next lovely order will show up here.</div>;
  return <div className="table-scroll"><table><thead><tr><th>ORDER</th><th>TABLE</th><th>ITEMS</th><th>STATUS</th><th>AMOUNT</th></tr></thead><tbody>{orders.map((order) => <tr key={order.id}><td><strong>#{order.id.slice(-5).toUpperCase()}</strong><small>{dateLabel(order.createdAt)}</small></td><td>{tableLabel(order.tableId)}</td><td>{(order.items || []).map((item) => `${item.quantity} × ${item.name}`).join(", ")}</td><td><span className={`order-status-pill status-${order.status}`}>{statusCopy[order.status]?.[0] || order.status}</span></td><td className="amount-cell">{money(order.total)}</td></tr>)}</tbody></table></div>;
}

function MenuManager({ items, error }) {
  const blank = { name: "", category: "Coffee", price: "", description: "", available: true };
  const [form, setForm] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [editing, setEditing] = useState("");
  const [importing, setImporting] = useState(false);
  const [searchTerm, setSearchTerm] = useState("");
  const [sortBy, setSortBy] = useState("menu");
  const visibleItems = items
    .filter((item) => `${item.name} ${item.category || ""} ${item.description || ""}`.toLowerCase().includes(searchTerm.trim().toLowerCase()))
    .sort((a, b) => {
      const byName = (a.name || "").localeCompare(b.name || "", undefined, { sensitivity: "base" });
      if (sortBy === "name-asc") return byName;
      if (sortBy === "name-desc") return -byName;
      if (sortBy === "category") return (a.category || "").localeCompare(b.category || "", undefined, { sensitivity: "base" }) || byName;
      if (sortBy === "price-asc") return Number(a.price) - Number(b.price) || byName;
      if (sortBy === "price-desc") return Number(b.price) - Number(a.price) || byName;
      return (a.sortOrder ?? Number.MAX_SAFE_INTEGER) - (b.sortOrder ?? Number.MAX_SAFE_INTEGER) || byName;
    });
  const managerCategories = [...new Set([
    ...categories.slice(1),
    ...items.map((item) => item.category).filter(Boolean),
    form.category,
  ])];
  const importPdfMenu = async () => {
    setImporting(true);
    setMessage("");
    setFormError("");
    try {
      const snapshot = await getDocs(collection(db, "menu"));
      const existing = new Set(snapshot.docs.map((entry) => {
        const item = entry.data();
        return `${item.category || ""}\u0000${(item.name || "").trim().toLowerCase()}`;
      }));
      const existingIds = new Set(snapshot.docs.map((entry) => entry.id));
      const missing = cafeMenuItems
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => !existing.has(`${item.category}\u0000${item.name.toLowerCase()}`));
      if (missing.length) {
        const batch = writeBatch(db);
        missing.forEach(({ item, index }) => {
          const baseId = `pdf-${item.category.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`;
          let itemId = baseId;
          let suffix = 2;
          while (existingIds.has(itemId)) itemId = `${baseId}-${suffix++}`;
          existingIds.add(itemId);
          batch.set(doc(db, "menu", itemId), {
            ...item,
            sortOrder: index,
            available: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        });
        await batch.commit();
      }
      setMessage(missing.length
        ? `Imported ${missing.length} menu items from the cafe menu. Existing items were left unchanged.`
        : "The cafe menu is already on your menu.");
    } catch (reason) {
      setFormError(reason.message);
    } finally {
      setImporting(false);
    }
  };
  const save = async (event) => {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    setFormError("");
    const data = { ...form, name: form.name.trim(), price: Number(form.price), description: form.description.trim(), updatedAt: serverTimestamp() };
    try {
      if (editing) await updateDoc(doc(db, "menu", editing), data);
      else await addDoc(collection(db, "menu"), { ...data, createdAt: serverTimestamp() });
      setForm(blank);
      setEditing("");
      setMessage(editing ? "Menu item updated." : "New menu item added.");
    } catch (reason) {
      setFormError(reason.message);
    } finally {
      setBusy(false);
    }
  };
  const edit = (item) => {
    setForm({ name: item.name, category: item.category || "Coffee", price: item.price, description: item.description || "", available: item.available !== false });
    setEditing(item.id);
    setMessage("");
  };
  const remove = async (item) => {
    if (!window.confirm(`Remove ${item.name} from the menu?`)) return;
    try {
      await deleteDoc(doc(db, "menu", item.id));
      setMessage(`${item.name} removed from the menu.`);
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  const toggleAvailable = async (item) => {
    try {
      await updateDoc(doc(db, "menu", item.id), { available: item.available === false, updatedAt: serverTimestamp() });
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  return (
    <div className="manager-page">
      <div className="workspace-heading"><div><p className="eyebrow">SOMETHING GOOD IS ALWAYS BAKING</p><h1>The menu.</h1><p className="muted">Keep your little menu fresh and up to date.</p></div><div className="menu-manager-actions"><button className="button button-outline" onClick={importPdfMenu} disabled={importing}>{importing ? "Importing..." : "Import cafe menu"} <Download size={14} /></button><span className="count-pill">{items.length} items</span></div></div>
      {error && <ErrorBanner message={error} />}{(formError || message) && (formError ? <ErrorBanner message={formError} /> : <div className="notice-banner"><Check size={16} />{message}<button onClick={() => setMessage("")}><X size={14} /></button></div>)}
      <div className="manager-two-col">
        <form className="panel manager-form" onSubmit={save}><div className="panel-heading"><div><p className="eyebrow">{editing ? "MAKE A LITTLE CHANGE" : "SOMETHING NEW"}</p><h2>{editing ? "Edit item" : "Add a menu item"}</h2></div>{editing && <button type="button" className="text-button" onClick={() => { setEditing(""); setForm(blank); }}>Cancel</button>}</div>
          <label>Item name<input required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Honey oat latte" /></label>
          <div className="form-row"><label>Category<select value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })}>{managerCategories.map((entry) => <option key={entry}>{entry}</option>)}</select></label><label>Price (रु)<input required type="number" min="1" step="1" value={form.price} onChange={(event) => setForm({ ...form, price: event.target.value })} placeholder="450" /></label></div>
          <label>A little description <span className="optional">(optional)</span><textarea maxLength={180} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="What makes it special?" /></label>
          <label className="checkbox-row"><input type="checkbox" checked={form.available} onChange={(event) => setForm({ ...form, available: event.target.checked })} /> Available to order</label>
          <button className="button button-dark full-button" disabled={busy}>{busy ? "Saving..." : editing ? "Save changes" : "Add to the menu"} <Plus size={15} /></button>
        </form>
        <section className="panel item-list-panel"><div className="panel-heading"><div><p className="eyebrow">ON THE MENU TODAY</p><h2>All the good stuff</h2></div></div>
          <div className="menu-list-controls">
            <label>Search items<input type="search" value={searchTerm} onChange={(event) => setSearchTerm(event.target.value)} placeholder="Name, category or description" /></label>
            <label>Sort by<select value={sortBy} onChange={(event) => setSortBy(event.target.value)}>
              <option value="menu">Menu order</option>
              <option value="name-asc">Name (A–Z)</option>
              <option value="name-desc">Name (Z–A)</option>
              <option value="category">Category</option>
              <option value="price-asc">Price (low to high)</option>
              <option value="price-desc">Price (high to low)</option>
            </select></label>
          </div>
          {items.length ? <><p className="menu-results-count">Showing {visibleItems.length} of {items.length} items</p>{visibleItems.length ? <div className="managed-items">{visibleItems.map((item) => <article className={`managed-item ${item.available === false ? "item-unavailable" : ""}`} key={item.id}><span className="managed-item-icon"><img src={menuImageForItem(item)} alt="" loading="lazy" decoding="async" /></span><div className="managed-item-info"><strong>{item.name}</strong><span>{item.category} <i /> {money(item.price)}</span></div><span className={`availability ${item.available === false ? "off" : ""}`}>{item.available === false ? "Sold out" : "Available"}</span><div className="managed-item-actions"><button className="text-button" onClick={() => edit(item)}>Edit</button><button className="text-button danger-text" onClick={() => remove(item)} aria-label={`Remove ${item.name}`}>Remove</button></div><button className="availability-toggle" onClick={() => toggleAvailable(item)}>{item.available === false ? "Make available" : "Mark sold out"}</button></article>)}</div> : <div className="small-empty">No menu items match that search. Try another name or category.</div>}</> : <div className="small-empty">Your menu is a blank page. Add that first favourite.</div>}
        </section>
      </div>
    </div>
  );
}

function TeamManager({ profiles, currentUserId, tables, error }) {
  const [form, setForm] = useState({
    name: "",
    email: "",
    role: "waiter",
    password: "",
    kitchenSection: "Kitchen",
    assignedTableIds: [],
  });
  const [busy, setBusy] = useState(false);
  const [formError, setFormError] = useState("");
  const [message, setMessage] = useState("");
  const [assignmentsTouched, setAssignmentsTouched] = useState(false);
  const availableTableIds = activeTableIds(tables);
  const availableTableKey = availableTableIds.join(",");
  const staff = profiles.filter((person) => person.role !== "manager" && person.id !== currentUserId);
  useEffect(() => {
    if (form.role === "waiter" && !assignmentsTouched && availableTableIds.length) {
      setForm((current) => ({ ...current, assignedTableIds: availableTableIds }));
    }
  }, [availableTableKey, form.role, assignmentsTouched]);
  const createStaff = async (event) => {
    event.preventDefault();
    if (form.role === "waiter" && !form.assignedTableIds.some((id) => availableTableIds.includes(id))) {
      setFormError("Assign at least one active table to this waiter. Set up tables first if needed.");
      return;
    }
    setBusy(true);
    setFormError("");
    setMessage("");
    let provisioner;
    try {
      provisioner = initializeApp(firebaseConfig, `staff-provisioner-${Date.now()}`);
      const { user: created } = await createUserWithEmailAndPassword(getAuth(provisioner), form.email.trim(), form.password);
      try {
        await setDoc(doc(db, "profiles", created.uid), {
          name: form.name.trim(),
          email: form.email.trim(),
          role: form.role,
          active: true,
          ...(form.role === "waiter" ? { assignedTableIds: form.assignedTableIds } : {}),
          ...(form.role === "kitchen" ? { kitchenSection: form.kitchenSection } : {}),
          createdAt: serverTimestamp(),
        });
      } catch (reason) {
        try {
          await deleteUser(created);
        } catch (cleanupError) {
          throw new Error(`${reason.message} Firebase account cleanup failed: ${cleanupError.message}`);
        }
        throw reason;
      }
      setMessage(`${form.name.trim()} added as ${form.role}.`);
      setForm({
        name: "",
        email: "",
        role: "waiter",
        password: "",
        kitchenSection: "Kitchen",
        assignedTableIds: availableTableIds,
      });
      setAssignmentsTouched(false);
    } catch (reason) {
      setFormError(reason.message);
    } finally {
      if (provisioner) {
        try {
          await deleteApp(provisioner);
        } catch (reason) {
          setFormError((current) => current || reason.message);
        }
      }
      setBusy(false);
    }
  };
  const toggleActive = async (person) => {
    try {
      await updateDoc(doc(db, "profiles", person.id), { active: person.active === false, updatedAt: serverTimestamp() });
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  const remove = async (person) => {
    if (!window.confirm(`Remove ${person.name}'s cafe access? Their Firebase sign-in account will remain but won't have staff permissions.`)) return;
    try {
      await deleteDoc(doc(db, "profiles", person.id));
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  return (
    <div className="manager-page"><div className="workspace-heading"><div><p className="eyebrow">GOOD PEOPLE MAKE GOOD COFFEE</p><h1>Your people.</h1><p className="muted">Create accounts and look after your cafe team.</p></div><span className="count-pill">{staff.filter((person) => person.active).length} active</span></div>
      {error && <ErrorBanner message={error} />}{formError && <ErrorBanner message={formError} />}{message && <div className="notice-banner"><Check size={16} />{message}<button onClick={() => setMessage("")}><X size={14} /></button></div>}
      <div className="manager-two-col team-layout"><form className="panel manager-form" onSubmit={createStaff}><div className="panel-heading"><div><p className="eyebrow">A NEW FACE</p><h2>Add a team member</h2></div></div><label>Full name<input required maxLength={80} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Their name" /></label><label>Email address<input required type="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="name@example.com" /></label><label>Role<select value={form.role} onChange={(event) => {
        const role = event.target.value;
        setForm({ ...form, role, assignedTableIds: role === "waiter" ? availableTableIds : [] });
        setAssignmentsTouched(false);
      }}><option value="waiter">Waiter</option><option value="kitchen">Kitchen</option></select></label>
        {form.role === "kitchen" && <label>Kitchen section<select value={form.kitchenSection} onChange={(event) => setForm({ ...form, kitchenSection: event.target.value })}>{kitchenSections.map((section) => <option key={section} value={section}>{section}</option>)}</select></label>}
        {form.role === "waiter" && <TableAssignmentPicker tables={tables} selectedTableIds={form.assignedTableIds} onChange={(assignedTableIds) => {
          setAssignmentsTouched(true);
          setForm((current) => ({ ...current, assignedTableIds }));
        }} />}
        <label>Temporary password<input required type="password" minLength={6} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 6 characters" /></label><button className="button button-dark full-button" disabled={busy}>{busy ? "Creating account..." : "Create account"} <Users size={15} /></button><p className="form-hint">Share the temporary password privately. Staff can change it from Firebase Authentication.</p></form>
        <section className="panel item-list-panel"><div className="panel-heading"><div><p className="eyebrow">YOUR TEAM</p><h2>People at the cafe</h2></div></div>{staff.length ? <div className="staff-list">{staff.map((person) => <article className={`staff-row ${person.active === false ? "staff-inactive" : ""}`} key={person.id}><span className="avatar">{(person.name || person.role).slice(0, 1).toUpperCase()}</span><div className="staff-info"><strong>{person.name}</strong><small>{person.email}</small></div><span className={`role-pill role-${person.role}`}>{person.role}</span><span className={`availability ${person.active === false ? "off" : ""}`}>{person.active === false ? "Inactive" : "Active"}</span>
          {person.role === "waiter" && <WaiterTableAssignmentEditor person={person} tables={tables} onError={setFormError} onSaved={setMessage} />}
          {person.role === "kitchen" && <KitchenSectionEditor person={person} onError={setFormError} onSaved={setMessage} />}
          <div className="managed-item-actions"><button className="text-button" onClick={() => toggleActive(person)}>{person.active === false ? "Reactivate" : "Deactivate"}</button><button className="text-button danger-text" onClick={() => remove(person)}>Remove access</button></div></article>)}</div> : <div className="small-empty">Your team list is empty. Add your first teammate.</div>}</section>
      </div>
    </div>
  );
}

function TableAssignmentPicker({ tables, selectedTableIds, onChange }) {
  const activeIds = activeTableIds(tables);
  const allActiveSelected = activeIds.length > 0 && activeIds.every((id) => selectedTableIds.includes(id));
  const toggleTable = (tableId) => {
    onChange(selectedTableIds.includes(tableId)
      ? selectedTableIds.filter((id) => id !== tableId)
      : [...selectedTableIds, tableId]);
  };
  const toggleActiveTables = () => {
    onChange(allActiveSelected
      ? selectedTableIds.filter((id) => !activeIds.includes(id))
      : [...new Set([...selectedTableIds, ...activeIds])]);
  };
  return (
    <fieldset className="table-assignment-picker">
      <legend>Waiter tables</legend>
      {tables.length ? <>
        <button type="button" className="text-button" onClick={toggleActiveTables}>{allActiveSelected ? "Clear active tables" : "Select all active tables"}</button>
        <div className="table-assignment-grid">
          {tables.slice().sort((a, b) => Number(a.id.replace("Table", "")) - Number(b.id.replace("Table", ""))).map((table) => (
            <label className={table.active === false ? "assignment-table inactive" : "assignment-table"} key={table.id}>
              <input type="checkbox" checked={selectedTableIds.includes(table.id)} onChange={() => toggleTable(table.id)} />
              {tableLabel(table.name || table.id)}
            </label>
          ))}
        </div>
        <span className="form-hint">Waiters can share tables. Only selected tables appear in this waiter’s order queue.</span>
      </> : <span className="form-hint">Set up the cafe tables on the Tables page before assigning a waiter.</span>}
    </fieldset>
  );
}

function WaiterTableAssignmentEditor({ person, tables, onError, onSaved }) {
  const activeIds = activeTableIds(tables);
  const assignmentsKey = JSON.stringify(person.assignedTableIds ?? null);
  const activeIdsKey = activeIds.join(",");
  const [selectedTableIds, setSelectedTableIds] = useState(() => (
    Array.isArray(person.assignedTableIds) ? person.assignedTableIds : activeIds
  ));
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setSelectedTableIds(Array.isArray(person.assignedTableIds) ? person.assignedTableIds : activeIds);
  }, [assignmentsKey, activeIdsKey]);
  const save = async () => {
    setBusy(true);
    onError("");
    try {
      await updateDoc(doc(db, "profiles", person.id), {
        assignedTableIds: [...new Set(selectedTableIds)],
        updatedAt: serverTimestamp(),
      });
      onSaved(`${person.name}'s table assignments were updated.`);
    } catch (reason) {
      onError(reason.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <details className="staff-assignment-editor">
      <summary>{Array.isArray(person.assignedTableIds) ? `${person.assignedTableIds.length} tables assigned · Manage` : "All tables assigned · Manage"}</summary>
      <TableAssignmentPicker tables={tables} selectedTableIds={selectedTableIds} onChange={setSelectedTableIds} />
      <button type="button" className="button button-outline" onClick={save} disabled={busy || !tables.length}>{busy ? "Saving..." : "Save table assignments"}</button>
    </details>
  );
}

function KitchenSectionEditor({ person, onError, onSaved }) {
  const [section, setSection] = useState(person.kitchenSection || "Kitchen");
  const [busy, setBusy] = useState(false);
  useEffect(() => setSection(person.kitchenSection || "Kitchen"), [person.kitchenSection]);
  const save = async () => {
    setBusy(true);
    onError("");
    try {
      await updateDoc(doc(db, "profiles", person.id), { kitchenSection: section, updatedAt: serverTimestamp() });
      onSaved(`${person.name}'s section was updated to ${section}.`);
    } catch (reason) {
      onError(reason.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="staff-kitchen-editor">
      <label>{person.kitchenSection || "Kitchen"} section<select value={section} onChange={(event) => setSection(event.target.value)}>{kitchenSections.map((option) => <option key={option} value={option}>{option}</option>)}</select></label>
      <button type="button" className="text-button" onClick={save} disabled={busy}>{busy ? "Saving..." : "Save section"}</button>
    </div>
  );
}

function TablesManager({ tables, error }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [formError, setFormError] = useState("");
  const [label, setLabel] = useState("");
  const [origin, setOrigin] = useState(window.location.origin);
  const tableRows = [...tables].sort((a, b) => Number(a.id.replace("Table", "")) - Number(b.id.replace("Table", "")));
  const initializeTables = async () => {
    setBusy(true);
    setFormError("");
    try {
      const existing = new Set(tables.map((table) => table.id));
      const missing = defaultTableIds
        .filter((id) => !existing.has(id));
      await Promise.all(missing.map((id) => setDoc(doc(db, "tables", id), {
        name: id,
        active: true,
        createdAt: serverTimestamp(),
      })));
      setMessage(`Tables 1–${maxTableNumber} are ready. Each has its own QR code.`);
    } catch (reason) {
      setFormError(reason.message);
    } finally {
      setBusy(false);
    }
  };
  const addTable = async (event) => {
    event.preventDefault();
    const number = Number(label.replace(/^Table\s*/i, ""));
    if (!Number.isInteger(number) || number < 1 || number > maxTableNumber) {
      setFormError(`Choose a table number from 1 to ${maxTableNumber}.`);
      return;
    }
    try {
      const id = `Table${number}`;
      await setDoc(doc(db, "tables", id), { name: id, active: true, createdAt: serverTimestamp() }, { merge: true });
      setMessage(`${id} is ready.`);
      setLabel("");
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  const toggle = async (table) => {
    try {
      await updateDoc(doc(db, "tables", table.id), { active: table.active === false, updatedAt: serverTimestamp() });
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  const remove = async (table) => {
    if (!window.confirm(`Remove ${table.name || table.id}? Its QR code will stop accepting orders.`)) return;
    try {
      await deleteDoc(doc(db, "tables", table.id));
    } catch (reason) {
      setFormError(reason.message);
    }
  };
  return (
    <div className="manager-page"><div className="workspace-heading"><div><p className="eyebrow">A SEAT AT THE TABLE</p><h1>Tables &amp; QR codes.</h1><p className="muted">Every table gets its own little front door to the menu.</p></div><span className="count-pill"><QrCode size={14} /> {tables.length} tables</span></div>
      {error && <ErrorBanner message={error} />}{formError && <ErrorBanner message={formError} />}{message && <div className="notice-banner"><Check size={16} />{message}<button onClick={() => setMessage("")}><X size={14} /></button></div>}
      <section className="panel tables-toolbar"><div><h2>Table setup</h2><p className="muted">Start with Table1 through Table{maxTableNumber}, or add an individual table.</p></div><div className="tables-toolbar-actions"><button className="button button-outline" onClick={initializeTables} disabled={busy}>{busy ? "Setting up..." : tables.length >= maxTableNumber ? "Set up missing tables" : `Set up ${maxTableNumber} tables`} <QrCode size={15} /></button><button className="button button-outline" onClick={() => window.print()} disabled={!tableRows.length}><Download size={15} /> Print QR codes</button></div><form className="add-table-form" onSubmit={addTable}><input value={label} onChange={(event) => setLabel(event.target.value)} aria-label="Table number" placeholder={`Table number (1–${maxTableNumber})`} /><button className="button button-dark">Add table <Plus size={14} /></button></form></section>
      <div className="qr-origin"><label>Site address for printed QR codes <input type="url" value={origin} onChange={(event) => setOrigin(event.target.value)} placeholder="https://your-cafe.example" /></label><span>Set this to your public website URL before printing.</span></div>
      {tableRows.length ? <div className="table-qr-grid">{tableRows.map((table) => {
        let qrValue = "";
        try {
          const url = new URL(window.location.pathname, origin || window.location.origin);
          url.searchParams.set("table", table.id);
          qrValue = url.toString();
        } catch {
          qrValue = "";
        }
        return <article key={table.id} className={`qr-card ${table.active === false ? "qr-inactive" : ""}`}><div className="qr-card-top"><span className="table-number">{table.name || table.id}</span><span className={`availability ${table.active === false ? "off" : ""}`}>{table.active === false ? "Inactive" : "Active"}</span></div><div className="qr-code-wrap">{qrValue ? <QRCodeSVG value={qrValue} size={124} level="M" includeMargin bgColor="#fffefa" fgColor="#30271f" /> : <span className="qr-error">Enter a valid website URL above to generate this code.</span>}</div><p>Scan for menu &amp; ordering</p><div className="qr-card-actions"><button className="text-button" onClick={() => toggle(table)}>{table.active === false ? "Activate" : "Deactivate"}</button><button className="text-button danger-text" onClick={() => remove(table)}>Remove</button></div></article>;
      })}</div> : <div className="empty-state"><span className="empty-icon"><QrCode size={22} /></span><h3>{maxTableNumber} tables, {maxTableNumber} little doorways.</h3><p>Set up Table1 through Table{maxTableNumber} to create your individual QR codes.</p><button className="button button-dark" onClick={initializeTables} disabled={busy}>Set up my tables <ArrowRight size={15} /></button></div>}
    </div>
  );
}

function ErrorBanner({ message }) {
  return <div className="error-banner"><CircleAlert size={16} /><span>{message}</span></div>;
}
