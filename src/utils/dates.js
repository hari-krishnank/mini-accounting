// Dates in the API are 'YYYY-MM-DD' strings; in the database they are Dates at UTC midnight.

export function toDateString(date) {
  if (!date) return null;
  return new Date(date).toISOString().slice(0, 10);
}

export function fromDateString(s) {
  return new Date(`${s}T00:00:00.000Z`);
}
