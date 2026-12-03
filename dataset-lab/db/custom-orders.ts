import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { orderDDL, saveSQL, attachSQL, paidSQL, type Order } from "../lib/build-order";
export function creemKey() {
  return process.env.CREEM_TEST_API_KEY;
}
let db: DatabaseSync | undefined;
function orders() {
  if (!db) {
    const dir = path.join(process.cwd(), ".local-data");
    mkdirSync(dir, { recursive: true });
    const conn = new DatabaseSync(path.join(dir, "custom-orders.sqlite"));
    try {
      conn.exec("PRAGMA busy_timeout=5000");
      conn.exec(orderDDL);
      db = conn;
    } catch (e) {
      conn.close();
      throw e;
    }
  }
  return db;
}
export async function saveOrder(id: string, sha: string, body: string) {
  orders().prepare(saveSQL).run(id, sha, body);
}
export async function loadOrder(id: string) {
  return orders().prepare("SELECT * FROM dataset_build_orders WHERE id=?").get(id) as
    Order | undefined;
}
export async function attachOrder(id: string, checkout: string, url: string) {
  orders().prepare(attachSQL).run(checkout, url, id, checkout);
}
export async function recordPaid(id: string, checkout: string, order: string) {
  orders().prepare(paidSQL).run(order, id, checkout, order);
}
