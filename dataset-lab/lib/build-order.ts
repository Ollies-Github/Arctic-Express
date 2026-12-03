export const exampleSha = "32371cf8dbcf82ea5b5e820a9b9aa2220ffd8417b2b0e0d6233444e7ed4bb498";
export const productId = "prod_6mkFQPLe4ohx5doPsBJDOP";
export const orderDDL =
  "CREATE TABLE IF NOT EXISTS dataset_build_orders (id TEXT PRIMARY KEY, digest TEXT NOT NULL, payload TEXT NOT NULL, checkout_id TEXT, checkout_url TEXT, paid_order TEXT)";
export const saveSQL =
  "INSERT INTO dataset_build_orders(id,digest,payload) VALUES(?,?,?) ON CONFLICT(id) DO NOTHING";
export const attachSQL =
  "UPDATE dataset_build_orders SET checkout_id=?,checkout_url=? WHERE id=? AND (checkout_id IS NULL OR checkout_id=?)";
export const paidSQL =
  "UPDATE dataset_build_orders SET paid_order=? WHERE id=? AND checkout_id=? AND (paid_order IS NULL OR paid_order=?)";
export type Order = {
  id: string;
  digest: string;
  payload: string;
  checkout_id: string | null;
  checkout_url: string | null;
  paid_order: string | null;
};
export type ProviderCheckout = {
  id?: string;
  checkout_url?: string;
  request_id?: string;
  metadata?: Record<string, string>;
  status?: string;
  mode?: string;
  product?: string | { id?: string; price?: number; currency?: string };
  order?: { id?: string; status?: string; currency?: string; product?: string; amount?: number };
};
export function testLink(raw: string | undefined) {
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" &&
      ["creem.io", "www.creem.io"].includes(u.hostname) &&
      /^\/test\/(?:checkout|payment)\//.test(u.pathname)
      ? u.href
      : null;
  } catch {
    return null;
  }
}
export function verifyPaid(c: ProviderCheckout, o: Order) {
  const pid = typeof c.product === "string" ? c.product : (c.product?.id ?? c.order?.product);
  return (
    !!c.order?.id &&
    c.id === o.checkout_id &&
    c.request_id === o.id &&
    c.metadata?.edition_sha256 === o.digest &&
    c.metadata?.application === "arctic-custom-v1" &&
    pid === productId &&
    c.status === "completed" &&
    c.order.status === "paid" &&
    c.order.currency?.toUpperCase() === "USD" &&
    c.order.amount === 500 &&
    c.mode === "test"
  );
}
