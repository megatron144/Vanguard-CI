import { io } from 'socket.io-client';
import { API_BASE } from './api.js';

export function createVanguardSocket() {
  const url = API_BASE || (typeof window !== 'undefined' ? window.location.origin : '');
  return io(url, {
    transports: ['websocket', 'polling'],
    autoConnect: true,
    reconnectionAttempts: 10,
    reconnectionDelay: 1000
  });
}
