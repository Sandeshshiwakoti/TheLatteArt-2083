const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { getFirestore, FieldValue } = require("firebase-admin/firestore");
const { onCall, HttpsError } = require("firebase-functions/v2/https");

initializeApp();
const db = getFirestore();

function requireCustomer(request) {
  if (!request.auth || request.auth.token.firebase?.sign_in_provider !== "anonymous") {
    throw new HttpsError("unauthenticated", "Sign in as a guest to place an order.");
  }
}

async function requireManager(request) {
  if (!request.auth || request.auth.token.firebase?.sign_in_provider === "anonymous") {
    throw new HttpsError("unauthenticated", "Sign in with an active manager account.");
  }
  const profile = await db.doc(`profiles/${request.auth.uid}`).get();
  if (!profile.exists || profile.data().role !== "manager" || profile.data().active !== true) {
    throw new HttpsError("permission-denied", "Manager access is required.");
  }
}

exports.recordVisit = onCall({ region: "asia-south1" }, async (request) => {
  requireCustomer(request);
  const tableId = request.data?.tableId;
  if (typeof tableId !== "string" || !/^Table([1-9]|10)$/.test(tableId)) {
    throw new HttpsError("invalid-argument", "Choose a valid cafe table.");
  }
  const table = await db.doc(`tables/${tableId}`).get();
  if (!table.exists || table.data().active !== true) {
    throw new HttpsError("failed-precondition", "This table is currently unavailable.");
  }
  await db.collection("visits").add({
    customerUid: request.auth.uid,
    tableId,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { recorded: true };
});

exports.createOrder = onCall({ region: "asia-south1" }, async (request) => {
  requireCustomer(request);
  const { tableId, customerName, items } = request.data || {};
  if (typeof tableId !== "string" || !/^Table([1-9]|10)$/.test(tableId)) {
    throw new HttpsError("invalid-argument", "Choose a valid cafe table.");
  }
  if (typeof customerName !== "string" || customerName.trim().length > 80) {
    throw new HttpsError("invalid-argument", "Please enter a name of 80 characters or fewer.");
  }
  if (!Array.isArray(items) || items.length < 1 || items.length > 30) {
    throw new HttpsError("invalid-argument", "Your order must contain between 1 and 30 items.");
  }

  const tableRef = db.doc(`tables/${tableId}`);
  const requested = new Map();
  for (const entry of items) {
    if (!entry || typeof entry.itemId !== "string"
      || !Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 20) {
      throw new HttpsError("invalid-argument", "One or more item quantities are invalid.");
    }
    if (requested.has(entry.itemId)) {
      throw new HttpsError("invalid-argument", "Each menu item should only appear once in the order.");
    }
    requested.set(entry.itemId, entry.quantity);
  }
  const refs = [...requested.keys()].map((id) => db.doc(`menu/${id}`));
  const [table, ...menuItems] = await db.getAll(tableRef, ...refs);
  if (!table.exists || table.data().active !== true) {
    throw new HttpsError("failed-precondition", "This table is currently unavailable.");
  }
  if (menuItems.some((item) => !item.exists || item.data().available !== true)) {
    throw new HttpsError("failed-precondition", "An item in your order is no longer available.");
  }
  if (menuItems.some((item) => !Number.isSafeInteger(item.data().price) || item.data().price < 1)) {
    throw new HttpsError("failed-precondition", "A menu item has an invalid price. Please contact the cafe.");
  }

  const orderItems = menuItems.map((doc) => {
    const item = doc.data();
    return {
      itemId: doc.id,
      name: item.name,
      price: item.price,
      quantity: requested.get(doc.id),
    };
  });
  const total = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  if (!Number.isSafeInteger(total)) {
    throw new HttpsError("failed-precondition", "The order total is invalid. Please contact the cafe.");
  }
  const order = await db.collection("orders").add({
    customerUid: request.auth.uid,
    customerName: customerName.trim() || "Guest",
    tableId,
    items: orderItems,
    total,
    status: "pending_waiter",
    remark: "",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });
  return { orderId: order.id };
});

exports.removeStaffAccount = onCall({ region: "asia-south1" }, async (request) => {
  await requireManager(request);
  const userId = request.data?.userId;
  if (typeof userId !== "string" || userId === request.auth.uid) {
    throw new HttpsError("invalid-argument", "Choose another staff account to remove.");
  }
  const profileRef = db.doc(`profiles/${userId}`);
  const profile = await profileRef.get();
  if (!profile.exists || !["waiter", "kitchen"].includes(profile.data().role)) {
    throw new HttpsError("not-found", "That waiter or kitchen account was not found.");
  }
  try {
    await getAuth().deleteUser(userId);
  } catch (error) {
    if (error.code !== "auth/user-not-found") {
      throw new HttpsError("internal", "The Firebase account could not be removed.");
    }
  }
  await profileRef.delete();
  return { removed: true };
});
