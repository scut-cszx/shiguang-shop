import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getStore } from "@netlify/blobs";
import { BlobsServer } from "@netlify/blobs/server";
import { handle } from "../netlify/shop.mjs";

const token = randomUUID();
const directory = await mkdtemp(join(tmpdir(), "shiguang-test-"));
const blobs = new BlobsServer({ directory, token });
const { port } = await blobs.start();
const store = getStore({
  name: "shiguang-shop",
  consistency: "strong",
  apiURL: "http://127.0.0.1:" + port,
  siteID: "local",
  token,
});
const api = createServer(async (req, res) => {
  const request = new Request("http://127.0.0.1" + req.url, {
    method: req.method,
    headers: req.headers,
    body: req.method === "GET" ? undefined : req,
    duplex: "half",
  });
  const result = await handle(request, store);
  res.writeHead(result.status, Object.fromEntries(result.headers));
  res.end(Buffer.from(await result.arrayBuffer()));
});
api.listen(18081, "127.0.0.1");
