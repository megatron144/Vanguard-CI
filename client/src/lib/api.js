export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/+$/, '');

export function getStoredApiKey() {
  try {
    return sessionStorage.getItem('vanguard_api_key') || '';
  } catch {
    return '';
  }
}

export function setStoredApiKey(key) {
  try {
    if (key) {
      sessionStorage.setItem('vanguard_api_key', key);
    } else {
      sessionStorage.removeItem('vanguard_api_key');
    }
  } catch {
    // ignore storage restriction
  }
}

async function request(path, options = {}) {
  const apiKey = getStoredApiKey();
  const headers = {
    'Content-Type': 'application/json',
    ...(apiKey ? { 'X-Vanguard-Key': apiKey } : {}),
    ...(options.headers || {})
  };

  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export function createScan(payload) {
  return request('/api/v1/scans', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
}

export function getScan(scanId) {
  return request(`/api/v1/scans/${encodeURIComponent(scanId)}`);
}

export function listScans() {
  return request('/api/v1/scans');
}

export function getStats() {
  return request('/api/v1/stats');
}
