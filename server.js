require('dotenv').config();
const path = require('path');
const express = require('express');
const { connectDb } = require('./src/db');
const requireAuth = require('./src/middleware/requireAuth');
const authRouter = require('./src/routes/auth');
const tasksRouter = require('./src/routes/tasks');

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;

const app = express();

// Render terminates HTTPS at a proxy and forwards plain HTTP to the app.
// Trusting one proxy hop makes req.secure true in production (so the session
// cookie gets the Secure flag) and false on http://localhost.
app.set('trust proxy', 1);

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'))); // empty until Phase 4

// Liveness check for Render. Deliberately does not touch the database.
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Public: register, login, logout. (/me checks the session itself.)
app.use('/api/auth', authRouter);

// Everything under /api/tasks needs a valid session.
app.use('/api/tasks', requireAuth, tasksRouter);

// Any other /api path is a 404 (JSON, not Express's default HTML page).
// requireAuth is mounted only on /api/tasks, so unknown paths are not answered with 401.
app.use('/api', (req, res) => {
  res.status(404).json({ error: 'Not found' });
});

// Error handler (must be last, and must keep all four parameters).
app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);

  // Malformed JSON body from express.json()
  if (err.type === 'entity.parse.failed') {
    return res.status(400).json({ error: 'Malformed JSON body' });
  }
  // Other client errors that Express marks as safe to show (e.g. 413 body too large)
  if (err.status >= 400 && err.status < 500 && err.expose) {
    return res.status(err.status).json({ error: err.message });
  }

  // Anything else: log the real error here, tell the client nothing specific.
  // Only the error is logged, never the request body (it can contain passwords).
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

async function start() {
  if (!MONGODB_URI) {
    console.error('MONGODB_URI is not set. Add it to .env locally or to Render > Environment.');
    process.exit(1);
  }

  try {
    await connectDb(MONGODB_URI); // also creates the indexes
    console.log('Connected to MongoDB Atlas');
  } catch (err) {
    // Log only the message: it explains the failure without echoing the connection string.
    console.error('Failed to connect to MongoDB:', err.message);
    process.exit(1);
  }

  app.listen(PORT, (err) => {
    if (err) {
      console.error('Failed to start server:', err.message);
      process.exit(1);
    }
    console.log(`Server listening on port ${PORT}`);
  });
}

start();
