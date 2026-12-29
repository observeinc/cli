export function parseDatasetId(value: string) {
  const id = Number(value);
  if (!Number.isInteger(id) || id <= 0) {
    throw new Error("Dataset ID must be a positive integer");
  }
  return id;
}

export function parseDropRate(value: string) {
  const rate = Number(value);
  if (value.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error("Drop rate must be a number between 0 and 1");
  }
  return rate;
}
