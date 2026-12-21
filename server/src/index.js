import { getJwtSecret } from './config.js';
import http from 'node:http';
import jwt from 'jsonwebtoken';
import { Server } from 'socket.io';
import { app } from './app.js';
import { clientOrigins } from './clientOrigins.js';
import { db } from './db/index.js';

// Validate JWT secret at startup (fails fast in production if missing or insecure)
const jwtSecret = getJwtSecret();

const server = http.createServer(app);
const io = new Server(server, { cors: { origin: clientOrigins } });
io.use((socket, next) => {
  const token = socket.handshake.auth?.token;
  if (!token) return next(new Error('Authentication required'));
  try {
    const payload = jwt.verify(token, jwtSecret);
    const user = db.prepare('SELECT id FROM users WHERE id = ?').get(payload.id);
    if (!user) return next(new Error('Session expired'));
    socket.data.userId = user.id;
    next();
  } catch {
    next(new Error('Session expired'));
  }
});
io.on('connection', socket => socket.join(`user:${socket.data.userId}`));
app.set('io', io);
const port = Number(process.env.PORT || 4000);
server.listen(port, () => console.log(`CivicGaps API listening on http://localhost:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close(() => {
      db.close();
      process.exit(0);
    });
  });
}
