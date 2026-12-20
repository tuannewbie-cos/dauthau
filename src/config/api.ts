const DEFAULT_LOCAL_API = ['http://', 'localhost', ':8000'].join('');

export const API_BASE_URL = (
  import.meta.env.VITE_API_BASE_URL || DEFAULT_LOCAL_API
).replace(/\/$/, '');
