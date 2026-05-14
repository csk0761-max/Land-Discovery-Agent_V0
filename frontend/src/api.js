const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000'
).replace(/\/+$/, '');
const API_TOKEN = import.meta.env.VITE_AUXILIUM_API_TOKEN || '';
const ADMIN_TOKEN = import.meta.env.VITE_AUXILIUM_ADMIN_TOKEN || '';

export function apiUrl(path) {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

export function authHeaders() {
  return API_TOKEN ? { Authorization: `Bearer ${API_TOKEN}` } : {};
}

export function adminHeaders() {
  const token = ADMIN_TOKEN || API_TOKEN;
  return token ? { Authorization: `Bearer ${token}` } : {};
}

export { API_BASE_URL };
