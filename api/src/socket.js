import { Server } from 'socket.io';
import mongoose from 'mongoose';
import { config } from './config.js';
import { logger } from './logger.js';
import { Scan } from './models/Scan.js';
import { getSubClient, isRedisUp, redisEvents } from './redis.js';
import { progressEmitter } from './embeddedWorker.js';

const PROGRESS_CHANNEL = 'vanguard:progress';
let io = null;
let subscribedToRedis = false;

async function attachRedisProgressSubscriber() {
  const sub = getSubClient();
  if (!sub || !isRedisUp() || subscribedToRedis) return;

  try {
    await sub.subscribe(PROGRESS_CHANNEL);
    subscribedToRedis = true;
    sub.on('message', (channel, message) => {
      if (channel !== PROGRESS_CHANNEL || !io) return;
      try {
        const event = JSON.parse(message);
        if (event?.scanId) {
          io.to(`scan:${event.scanId}`).emit('progress', event);
        }
      } catch (err) {
        logger.debug({ err: err.message }, 'Invalid progress message from Redis');
      }
    });
  } catch (err) {
    logger.warn({ err: err.message }, 'Could not subscribe to Redis progress channel');
  }
}

export function initSocket(httpServer) {
  io = new Server(httpServer, {
    cors: {
      origin: config.CORS_ORIGINS,
      methods: ['GET', 'POST'],
      credentials: true
    },
    transports: ['websocket', 'polling']
  });

  io.on('connection', (socket) => {
    socket.on('subscribe', async (payload) => {
      const scanId = typeof payload === 'string' ? payload : payload?.scanId;
      if (!scanId || !mongoose.Types.ObjectId.isValid(scanId)) {
        return;
      }

      const room = `scan:${scanId}`;
      await socket.join(room);

      try {
        const scan = await Scan.findById(scanId).lean();
        if (scan && Array.isArray(scan.stages)) {
          for (const stage of scan.stages) {
            socket.emit('progress', {
              scanId: String(scan._id),
              stage: stage.name,
              at: stage.at,
              ...(stage.detail ? { detail: stage.detail } : {})
            });
          }
        }
      } catch (err) {
        logger.debug({ err: err.message, scanId }, 'Failed replaying scan stages on subscribe');
      }
    });
  });

  progressEmitter.on('progress', (event) => {
    if (io && event?.scanId) {
      io.to(`scan:${event.scanId}`).emit('progress', event);
    }
  });

  attachRedisProgressSubscriber();
  redisEvents.on('transition', ({ redisUp }) => {
    if (redisUp) {
      attachRedisProgressSubscriber();
    } else {
      subscribedToRedis = false;
    }
  });

  return io;
}

export async function closeSocket() {
  if (io) {
    await new Promise((resolve) => io.close(resolve));
    io = null;
  }
}
