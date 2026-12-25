# The Latte Art Books & Bakes

A responsive React + Firebase cafe ordering and operations app for The Latte Art Books & Bakes, Damak-6, Jhapa, Koshi, Nepal.

## Set up Firebase

1. Create a Firebase project and register a web app.
2. Enable **Authentication → Sign-in method → Email/Password** and **Anonymous**.
3. Create a Cloud Firestore database.
4. Copy `.env.example` to `.env.local` and copy each Firebase web app value into its matching `VITE_FIREBASE_*` entry. Use the `KEY=value` format shown in the example; do not paste the JavaScript SDK snippet. Restart `npm run dev` after changing the file.
5. Use Node.js 24.12 or newer and run `npm install` in the project root.
6. Install the Firebase CLI, sign in, and select your project with `firebase login` and `firebase use --add`.
7. Build and deploy the site and security rules: `npm run build` then `firebase deploy --only hosting,firestore:rules`.
8. In Firebase Authentication, create the first manager account. In Firestore, create `profiles/{manager-uid}` with `name`, `email`, `role: "manager"`, and `active: true`. This one-time bootstrap grants access to the manager workspace.
9. Run `npm run dev` for local work. From the manager's Menu screen, choose **Import cafe menu** to add the PDF menu items and रु prices. Existing items are kept unchanged. The manager can also add menu items and staff, and initialize up to 30 cafe tables from the Tables screen.

The app stays on Firebase's Spark (no-cost) plan: it does not process or verify payments or use Cloud Functions. Customers can scan or download the cafe's static Fonepay QR from the order drawer, then confirm payment with staff. Orders and QR visits are written directly to Firestore in atomic batches, with security rules checking the active table and each menu item's current name, availability, and price. An order can contain up to 18 different items, with a maximum quantity of 20 per item. Deploying the site requires a public Hosting URL; set that URL on the manager Tables screen before printing QR codes.

Menu cards use item-specific photos from the `public/menu-images/Menu images` collection where filenames match the cafe menu. They are cropped to focus on the dish and optimized as local WebP files below 250 KB each. Items without a matching source photo use the existing category photos. Watermarked stock images in the source folder are left untouched and unused.

The customer menu uses the cafe's cropped official logo, hides staff sign-in on table QR pages, and provides a category dropdown with larger text and touch-friendly controls on mobile and desktop. Table QR pages show the bundled menu immediately while Firebase checks the current menu and table; ordering is enabled once the live menu, active table, and customer sign-in are confirmed.

## Roles

- **Customer:** browse available menu items, order from a table QR code, and follow live order status, per-item delivery updates, and kitchen remarks while the page is open.
- **Waiter:** receive and confirm orders only for assigned tables, then send them to the kitchen. Managers can assign multiple tables to a waiter, share a table between waiters, or assign all tables.
- **Kitchen:** each account is assigned to Kitchen, Bar1, or Bar2. Kitchen handles food and non-beverage categories; Bar1 handles Tea and Hookah; Bar2 handles other beverage categories such as coffee, cold drinks, juices, and smoothies. Each section sees only its own items, accepts an incoming order once, and marks its items ready independently. Kitchen accounts share live order and item states, so updates appear across kitchen devices. Kitchen staff can cancel with a remark visible to the customer, waiter, and manager. An accepted order can be cancelled for up to two minutes after acceptance; Firestore rules enforce this limit.
- **Manager:** maintain menu items, staff profiles, and tables; view live order, sales, and visit analytics; and oversee ready-item delivery.

Staff accounts created by a manager use Firebase Email/Password authentication. Staff can request a password reset from the sign-in page. Waiters and managers can mark each ready order item delivered separately; partially delivered orders stay in the delivery queue until every item is marked. Managers can permanently clear all orders, order items, and visit history from the dashboard by typing `CLEAR HISTORY`; menu items, staff profiles, and tables are retained. Removing a waiter or kitchen member removes their Firestore profile and immediately blocks cafe access; the Firebase Authentication identity remains and can be deleted separately in Firebase Console. The Tables screen can initialize QR codes for Table1 through Table30; each table can also be added individually.

Manager, waiter, and kitchen pages show controls to enable alerts and install the app for 30 seconds after staff sign-in. On iPhone/iPad, open the site in Safari and use **Share → Add to Home Screen**; on Android, use **Install app** or the browser's **Add to Home screen** option. Staff must enable notifications on each device. On Firebase Spark, order alerts work only while the app is open and connected; installing the app does not keep it running after it is closed. Closed-app push notifications require Firebase Cloud Messaging with a trusted server sender, which is outside the free Spark-only setup. Customer checkout also plays a short confirmation sound.

## Data and analytics

The manager dashboard summarizes orders, sales, visits, and customer spend from Firestore data and supports CSV export. It is an in-app operational analytics view, not a connected Microsoft Power BI tenant. A Power BI service integration requires the cafe's own Microsoft tenant, dataset, and credentials.
