/** ルーターの応答の入れ子の値を、型を決めずに object として読めるかを確かめる */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
