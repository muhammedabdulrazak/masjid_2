# Mobile administration

Use Node 24 and npm. From this directory run `npm ci`, then `npm run dev`. The Vite server uses http://127.0.0.1:8080/admin/ and proxies /api to the service on port 8000, including WebSockets. The TV renderer is served by running `node server.js` from the repository root on port 4173. PUBLIC_URL must match the browser origin. The [native launcher](../README.md) can start all three.

Run `npm run build` to type-check and create dist. The production Nginx image copies this output and the original TV assets into separate paths. The installable PWA registers its service worker only in production. Use HTTPS or a local loopback origin and the browser's install or Add to Home Screen action. API responses, uploaded media and account credentials stay out of the service worker cache.

The site uses hash navigation so reset tokens do not enter HTTP request paths. The React Query cache is cleared at sign-out. The preview sends configuration and authorized media to a same-origin iframe. The preview has no machine credentials of its own, never plays Adhan audio and never acknowledges TV commands.
