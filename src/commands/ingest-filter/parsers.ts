export function parseDatasetId(value: string) {
  if (!/^[1-9]\d*$/.test(value)) {
    throw new Error("Dataset ID must be a positive integer");
  }
  return value;
}

export function parseDropRate(value: string) {
  const rate = Number(value);
  if (value.trim() === "" || !Number.isFinite(rate) || rate < 0 || rate > 1) {
    throw new Error("Drop rate must be a number between 0 and 1");
  }
  return rate;
}

export function parsePipeline(value: string) {
  if (value.trim() === "") {
    throw new Error("Pipeline must not be empty");
  }
  return value;
}
