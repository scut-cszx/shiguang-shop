import { getStore } from "@netlify/blobs";
import { handle } from "../shop.mjs";

export const config = { path: ["/api/*", "/uploads/*"] };

export default async function shop(request) {
  const store = getStore({ name: "shiguang-shop", consistency: "strong" });
  return handle(request, store);
}
