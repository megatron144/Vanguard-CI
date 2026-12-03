import mongoose from 'mongoose';
import { config } from './config.js';
import { logger } from './logger.js';

export function isMongoUp() {
  return mongoose.connection.readyState === 1;
}

export async function connectMongo(uri = config.MONGO_URI) {
  mongoose.connection.on('connected', () => {
    logger.info('MongoDB connected');
  });
  mongoose.connection.on('disconnected', () => {
    logger.warn('MongoDB disconnected');
  });
  mongoose.connection.on('error', (err) => {
    logger.error({ err: err.message }, 'MongoDB error');
  });

  await mongoose.connect(uri);
  return mongoose.connection;
}

export async function closeMongo() {
  await mongoose.disconnect();
}
