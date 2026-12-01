require('dotenv').config();
const express = require('express');
const { connectDb } = require('./src/db');

const PORT = process.env.PORT || 3000;
const MONGODB_URI = process.env.MONGODB_URI;

const app = express();

// Liveness check for Render. Deliberately does not touch the database.
app.get('/health', (req, res) => {
  res.status(200).json({ status: 'ok' });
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