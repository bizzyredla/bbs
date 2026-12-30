# Tripod Golf

A personal launch monitor and swing analyzer that needs only an iPhone and a tripod. Static files, no build step, no server: video is decoded, analyzed and stored on the phone.

Served at `/golf/`. Needs HTTPS (or localhost) and Safari on iOS 17 or later.

- `js/track.js`: finds the resting ball, the impact frame and the ball in flight
- `js/swing.js`: swing phases and body measurements from pose landmarks
- `js/physics.js`: carry from ball speed, launch angle and typical spin per club
- `js/analyze.js`: runs the pipeline; `js/video.js` and `js/pose.js` wrap the vendored libraries
- `sw.js`: offline cache. Bump `APP` whenever an app file changes, or phones keep the old version.

Tests: `node --test golf/test/unit.test.mjs`
