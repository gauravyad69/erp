# ERP Mobile (Flutter)

Flutter client for the ERP REST API: login with silent token refresh,
trial-balance dashboard, invoices (list/detail/create), receipt
recording against open documents, read-only journals, and
notifications. Material 3 bottom navigation:
Dashboard · Invoices · Payments · Journals · Notifications.

## Stack

- **Flutter** (stable) / Dart — `flutter_riverpod` (state),
  `go_router` (routing + auth guard), `dio` (HTTP),
  `flutter_secure_storage` (session persistence), `intl` (dates).
- See `pubspec.yaml` for exact versions.

## Setup

Requirements: Flutter stable SDK on your PATH
(`flutter --version`), and for Android builds an Android SDK
(`flutter doctor` should be happy).

```bash
cd apps/mobile
flutter pub get
```

## API base URL

The base URL is configurable at build/run time via `--dart-define`
and defaults to the Android-emulator address of the API on the dev
host:

```
http://10.0.2.2:3000/api/v1
```

Examples:

```bash
# Android emulator (default)
flutter run

# Physical device on the same LAN (use your dev host's LAN IP)
flutter run --dart-define=API_BASE_URL=http://192.168.1.10:3000/api/v1

# Web / desktop against a local API
flutter run -d chrome --dart-define=API_BASE_URL=http://localhost:3000/api/v1
```

The login screen displays the effective base URL so misconfiguration
is easy to spot. Authenticated requests send
`Authorization: Bearer <accessToken>` and `X-Tenant-Id: <tenantId>`
(the tenant comes from the login response, never from user input).

## Run

```bash
flutter run                        # Android emulator / connected device
flutter run -d chrome              # Web fallback
```

Make sure the API is running (`pnpm dev` from the repo root, API on
port 3000) and seeded/signed up so you can log in.

## Auth behaviour

- `POST /auth/login {email, password}` — errors are shown inline,
  including HTTP 429 (rate limited) with a "wait and retry" hint.
- The session (access + refresh tokens, tenant, user) is stored in
  secure storage and restored on launch.
- On any authenticated 401, a Dio interceptor performs a
  **single-flight** `POST /auth/refresh` (concurrent 401s share one
  refresh call) and retries the original request **exactly once**
  with the rotated tokens. If refresh fails, the session is cleared
  and the router guard redirects to `/login`.
- Logout calls `POST /auth/logout {refreshToken}` (best effort) and
  clears the stored session.
- Mutating calls (`POST /sales/invoices`, `POST /payments`) send an
  `Idempotency-Key` header; one key is generated per form and reused
  across retries from that form.

## Money handling

API money values are decimal strings (e.g. `"1299.50"`) or integer
minor-unit strings (journal lines: `debitMinor`/`creditMinor`).
The app **never parses money to `double`** — formatting and
comparisons happen on digit strings / `BigInt`
(`lib/src/core/money.dart`), with explicit half-up rounding to the
currency exponent (2 by default; JPY/KRW/VND/CLP = 0, KWD/BHD/… = 3).

## Endpoints used

| Area       | Call                                              |
| ---------- | ------------------------------------------------- |
| Auth       | `POST /auth/login`, `/auth/refresh`, `/auth/logout` |
| Dashboard  | `GET /accounting/trial-balance`                   |
| Invoices   | `GET /sales/invoices`, `GET /sales/invoices/:id`, `POST /sales/invoices` |
| Payments   | `GET /payments/open-documents?direction=receipt`, `POST /payments` |
| Journals   | `GET /accounting/journal-entries`, `GET /accounting/journal-entries/:id` |
| Alerts     | `GET /notifications?limit=50`                     |

Create-invoice lines send
`{description, quantity, unitPrice, accountCode}` plus optional
`taxRatePercent` (the API's field name for the optional tax %).
Receipts send
`{direction: "receipt", amount, currency, accountCode: "1010",
allocations: [{invoiceId, amount}]}` with the amount prefilled from
the document's remaining balance.

## Develop / verify

```bash
flutter analyze        # static analysis (must be clean)
flutter test           # unit + widget tests
flutter build apk --debug
```

Tests cover money formatting from strings (`test/money_test.dart`),
API model parsing (`test/models_test.dart`), the 401
refresh-and-retry logic including single-flight behaviour
(`test/auth_interceptor_test.dart`, mocked Dio adapter), the login
flow against a mocked adapter (`test/widget_login_test.dart`),
dashboard totals from fixture JSON and the auth guard
(`test/widget_dashboard_test.dart`), and invoice creation payloads
(`test/widget_create_invoice_test.dart`).

## Layout

```
lib/
  main.dart
  src/
    config.dart              API base URL (dart-define)
    app.dart                 GoRouter + auth guard + bottom-nav shell
    theme.dart               Material 3 theme
    providers.dart           Riverpod providers, AuthNotifier
    core/
      money.dart             string/BigInt money formatting
      api_exception.dart     readable API errors (incl. 429)
      token_store.dart       secure-storage session store
      auth_interceptor.dart  Bearer/tenant headers + refresh-on-401
    models/models.dart       API response models
    repositories/erp_repository.dart
    screens/                 login, dashboard, invoices, payments,
                             journals, notifications
    widgets/common_widgets.dart
test/                        fakes + unit/widget tests
```

Note: Android cleartext HTTP is enabled in
`android/app/src/main/AndroidManifest.xml` because the dev API is
reached over plain HTTP on emulator/LAN addresses. Point
`API_BASE_URL` at an HTTPS URL for production builds.
