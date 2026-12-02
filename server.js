require('dotenv').config();
const path = require('path');
const express = require('express');
const { connectDb } = require('./src/db');
const tasksRouter = require('./src/routes/tasks');

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public'))); // empty until Phase 4

// Liveness check for Render. Deliberately does not touch the database.
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
});

// Phase 3b: mount /api/auth here, and put requireAuth in front of /api/tasks.
app.use('/api/tasks', tasksRouter);

// Any other /api path is a 404 (JSON, not Express's default HTML page).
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
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

async function start() {
  if (!MONGODB_URI) {
    console.error('MONGODB_URI is not set. Add it to .env locally or to Render > Environment.');
    process.exit(1);
  }

  try {
    await connectDb(MONGODB_URI);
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
