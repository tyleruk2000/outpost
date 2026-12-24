/**
 * Serving an archive's pages to the browser, through a proxy in front of kiwix-serve.
 *
 * The proxy is the security boundary. A ZIM archive is a copy of someone else's web
 * site, scripts included. Served from Outpost's own origin those scripts could call
 * Outpost's API, and change or delete the library, without anyone meaning them to. So
 * every proxied response carries a Content Security Policy `sandbox` without
 * `allow-same-origin`: the page runs in an origin of its own, cannot read Outpost's
 * responses or make changing requests that Outpost accepts, and cannot load anything
 * from the internet.
 */
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
import { READER_MARKS_SCRIPT } from "@outpost/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../../core/context.ts";
import type { AppError } from "../../core/errors.ts";
import { writeOwnFileSync } from "../../core/fs-safe.ts";
import { randomToken } from "../../core/ids.ts";
import type { CollectionRow } from "../collections/service.ts";
import type { KiwixConnection } from "./server.ts";
import { zimOf } from "./state.ts";

/** What a proxied page may do: run its own scripts, in an origin of its own. */
const SANDBOX = "sandbox allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads";

/**
 * A small script added to every archive page, so that the reader around it knows which
 * page is on show and what was pressed, which pages of the same archive it links to
 * (for learning progress: "3 of 5 done in Fractions"), and when a video on it has played
 * to the end. It only ever sends messages up to the reader, and only to a reader at the
 * page's own origin (the address the browser opened it at: a LAN address, a host name or a
 * Tailscale name alike), never takes any (the script for highlights after it, `MARKS`, takes one), and the
 * page's sandbox is the same with it as without. It is placed before the archive's own scripts
 * and keeps its own reference to how a link's address is read: books made from web
 * sites carry a script that makes every link report the address it had on the live
 * site, which would make files inside the archive look as if they were on the internet.
 *
 * It begins by giving the page stand-ins for three things a browser refuses a page in a
 * sandbox outright, by throwing: `document.cookie`, `localStorage` and `sessionStorage`.
 * Ordinary web-app code touches them in passing (a request library looks for a cookie
 * before every request) and a page that is a small web app stopped there: "Failed to
 * load channel data". The stand-ins hold nothing but what the page itself puts in them,
 * for as long as the page is open, and give it no access to anything.
 */
const BRIDGE = `<script>(function(){try{try{Object.defineProperty(document,"cookie",{configurable:true,get:function(){return""},set:function(){}})}catch(e){}var M=function(){var m={};return{getItem:function(k){return Object.prototype.hasOwnProperty.call(m,k)?m[k]:null},setItem:function(k,v){m[k]=String(v)},removeItem:function(k){delete m[k]},clear:function(){m={}},key:function(i){return Object.keys(m)[i]||null},get length(){return Object.keys(m).length}}};["localStorage","sessionStorage"].forEach(function(n){try{window[n]}catch(e){try{Object.defineProperty(window,n,{configurable:true,value:M()})}catch(x){}}})}catch(e){}try{var G=Element.prototype.getAttribute,O=location.protocol+"//"+location.host,P=function(m){parent.postMessage(m,O)};var F=/\\.(pdf|epub)$/i,X=/\\.(pdf|epub|txt|md|markdown)$/i;var R=function(a){var h=G.call(a,"href");if(h==null)return null;try{var u=new URL(h,location.href);return u.protocol==="http:"||u.protocol==="https:"?u:null}catch(x){return null}};var T=function(a){return(a.textContent||"").replace(/\\s+/g," ").trim().slice(0,200)};var s=function(){P({type:"outpost:reader",path:location.pathname,hash:location.hash,title:document.title})};var l=function(){try{var o=[],n={},a=document.querySelectorAll("a[href]");for(var i=0;i<a.length&&o.length<300;i++){var u=R(a[i]);if(!u)continue;var w=u.host===location.host;if(!(w?F:X).test(u.pathname))continue;u.hash="";var k=w?u.pathname:u.href;if(n[k])continue;n[k]=1;o.push({href:k,inside:w,text:T(a[i])})}P({type:"outpost:links",path:location.pathname,links:o});var q=[],m={},Y=/\\.(css|js|mjs|json|png|jpe?g|gif|svg|webp|avif|ico|bmp|mp4|webm|ogv|ogg|mp3|wav|m4a|vtt|srt|woff2?|ttf|otf|zip|pdf|epub|txt|md|markdown)$/i;for(var j=0;j<a.length&&q.length<600;j++){var v=R(a[j]);if(!v||v.host!==location.host||v.pathname===location.pathname||Y.test(v.pathname)||m[v.pathname])continue;m[v.pathname]=1;q.push(v.pathname)}P({type:"outpost:pages",path:location.pathname,links:q})}catch(e){}};s();addEventListener("DOMContentLoaded",function(){s();l()});addEventListener("hashchange",s);addEventListener("ended",function(e){var t=e.target;if(!t||t.tagName!=="VIDEO")return;var d=t.duration,p=0;try{for(var i=0;i<t.played.length;i++)p+=t.played.end(i)-t.played.start(i)}catch(x){}P({type:"outpost:ended",path:location.pathname,played:d>0?p/d:0})},true);addEventListener("click",function(e){var a=e.target&&e.target.closest&&e.target.closest("a[href]");if(!a)return;var u=R(a);if(!u)return;if(u.host!==location.host){e.preventDefault();P({type:"outpost:external",href:u.href})}else if(F.test(u.pathname)){e.preventDefault();P({type:"outpost:file",path:u.pathname,text:T(a)})}},true)}catch(e){}})();</script>`;

/**
 * A second script, after the bridge, for highlights on archive pages (the text is in
 * packages/shared/src/reader-marks.ts, where what it does is set out). It reports what is
 * selected, and it is the one thing on a page that takes a message: the passages to mark,
 * and only from the window framing the page when that window is at the page's own address.
 * The sandbox and the policy are the same with it as without.
 */
const MARKS = `<script>${READER_MARKS_SCRIPT}</script>`;

/**
 * The address archive pages are framed at, which only this Outpost's own screens can learn.
 *
 * A proxied page runs in a sandbox with an origin of its own, so to the browser its own
 * scripts loaded as modules, its fonts and its fetches of its own data are requests from
 * another origin ("Origin: null"), and the answers are kept from the page unless the server
 * says it may have them. Archives whose pages are a small web app (most video collections)
 * showed nothing at all for that reason. Saying so at the plain address would let any page
 * on any site, through a sandboxed frame of its own, read what this library holds: the
 * address is the same on every Outpost and archive names are public. A sandboxed page does
 * not tell the server where a request came from either (browsers send no Referer from one),
 * so there is nothing in the request to tell an archive's own page from a stranger's.
 *
 * So the reader frames archive pages under a second first segment, a long random word made
 * once for this installation and kept in the data folder. The page's own relative addresses
 * carry it without knowing it; the API hands it only to Outpost's own screens, whose answers
 * another site cannot read; and only requests under it are told they may be read.
 */
export function readerSecret(dataDir: string): string {
  const file = path.join(dataDir, "reader-token");
  try {
    const kept = fs.readFileSync(file, "utf8").trim();
    if (/^[A-Za-z0-9_-]{32,}$/.test(kept)) return kept;
  } catch {
    // Not made yet.
  }
  const made = randomToken(24);
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    writeOwnFileSync(file, `${made}\n`, 0o600);
  } catch {
    // A folder that cannot be written to still gets a word, for as long as this process runs.
  }
  return made;
}

const MAX_HTML_BYTES = 32 * 1024 * 1024;
/**
 * The fixed first segment of reference-content addresses, kept so that links people have
 * saved go on working and Outpost's own viewer can read a file. Pages are framed under
 * the installation's secret instead (`readerSecret`).
 */
export const CONTENT_TOKEN = "open";
/** Only a book's pages and its icon are reachable; search and the rest of kiwix-serve are not. */
const escapeHtml = (text: string) =>
  text.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** What a page of a reference collection says while the collection's storage location is not connected. Self-contained. */
export function awayPage(title: string, where: string): string {
  return `<!doctype html><html lang="en-GB"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escapeHtml(title)}: not connected</title><style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:2rem 1rem;color:#1d2a2e;background:#f7f9f9}main{max-width:36rem;margin:0 auto}h1{font-size:1.25rem;margin:0 0 .75rem}p{margin:0 0 .75rem}@media (prefers-color-scheme:dark){body{color:#e4ecec;background:#141c1e}}</style></head><body><main><h1>“${escapeHtml(where)}” is not connected</h1><p>${escapeHtml(title)} is kept on “${escapeHtml(where)}”, which Outpost cannot reach just now. Nothing has been lost: the page opens again here as soon as the drive or share is back.</p><p>If it is a network share, check that its server is switched on and on the same network. Storage in Outpost says which locations are connected.</p></main></body></html>`;
}

const isAllowedPath = (rest: string) => rest.startsWith("content/") || /^raw\/[^/]+\/meta\/Illustration_48x48@1$/.test(rest);
const passThroughHeaders = ["content-type", "etag", "last-modified", "content-range", "accept-ranges"];

export interface ProxyOptions {
  /** The installation's secret first segment (`readerSecret`). */
  secret: string;
  connection: KiwixConnection;
  upstream: (pathAndQuery: string, init?: RequestInit) => Promise<Response>;
  zimCollections: () => CollectionRow[];
}

export function registerProxy(app: FastifyInstance, ctx: AppContext, options: ProxyOptions): void {
  const { secret, connection, upstream, zimCollections } = options;
  const { storage } = ctx.services;
  app.route<{ Params: { token: string; "*": string } }>({
    method: ["GET", "HEAD"],
    url: "/kiwix/:token/*",
    async handler(request, reply) {
      if (request.params.token !== CONTENT_TOKEN && request.params.token !== secret) {
        return reply.status(404).type("text/plain").send("There is nothing at this address.");
      }
      const rest = request.params["*"];
      if (rest.includes("..") || !isAllowedPath(rest)) {
        return reply.status(404).type("text/plain").send("Not found.");
      }
      // A book whose storage location is away is not in the reader's library, and the reader would say only "Page not
      // found". Said here instead, with where it is and that nothing is lost: a search result or a bookmark leads here.
      const book = /^(?:content|raw)\/([^/]+)/.exec(rest)?.[1];
      const away = book
        ? zimCollections().find((row) => zimOf(row)?.bookName === decodeURIComponent(book) && !storage.isAvailable(row.locationId))
        : undefined;
      if (away) {
        const where = (() => {
          try {
            return storage.get(away.locationId).name;
          } catch {
            return "its storage location";
          }
        })();
        return reply
          .status(503)
          .header("Cache-Control", "no-store")
          .header("Retry-After", "60")
          .type("text/html; charset=utf-8")
          .send(awayPage(away.title, where));
      }
      const query = request.url.includes("?") ? request.url.slice(request.url.indexOf("?")) : "";
      const headers: Record<string, string> = { "accept-encoding": "identity" };
      for (const name of ["range", "if-none-match", "if-modified-since", "accept"]) {
        const value = request.headers[name];
        if (typeof value === "string") headers[name] = value;
      }
      const prefix = `/kiwix/${request.params.token}`;
      const response = await upstream(
        `${rest
          .split("/")
          .map((part) => encodeURIComponent(part).replace(/%40/g, "@"))
          .join("/")}${query}`,
        { method: request.method, headers },
      ).catch((error: AppError) => {
        reply.status(502).header("Cache-Control", "no-store").type("text/plain");
        return error.message;
      });
      if (typeof response === "string") return reply.send(response);

      const origin = `${request.protocol}://${request.headers.host}`;
      reply.status(response.status);
      for (const name of passThroughHeaders) {
        const value = response.headers.get(name);
        if (value) reply.header(name, value);
      }
      reply
        // Framed only by Outpost's own screens, so a page on another site cannot show it. 'self' is
        // the page's own address, however it was reached (LAN address, host name, Tailscale, a proxy).
        .header(
          "Content-Security-Policy",
          `default-src 'self' ${origin} data: blob: 'unsafe-inline' 'unsafe-eval'; frame-ancestors 'self'; ${SANDBOX}`,
        )
        .header("Referrer-Policy", "no-referrer")
        .header("Vary", "Origin")
        .header("X-Content-Type-Options", "nosniff")
        // Pages and files are kept for an hour; a failure never is. kiwix-serve's "Page not found" while it had lost
        // its library was kept by the browser for an hour after it had recovered (outpost-je5e).
        .header("Cache-Control", response.status < 400 ? "private, max-age=3600" : "no-store")
        .removeHeader("X-Frame-Options");

      // Only under the secret address, and only to a page with no origin of its own: see `readerSecret`.
      if (request.params.token === secret && request.headers.origin === "null") reply.header("Access-Control-Allow-Origin", "null");

      // kiwix-serve redirects to its own addresses; send the browser back through the proxy.
      const location = response.headers.get("location");
      if (location) {
        const target = new URL(location, `${connection.baseUrl()}/`);
        reply.header("Location", `${prefix}${target.pathname}${target.search}`);
      }

      if (request.method === "HEAD" || !response.body || response.status === 304) {
        await response.body?.cancel();
        return reply.send();
      }
      const type = response.headers.get("content-type") ?? "";
      const length = Number(response.headers.get("content-length")) || 0;
      if (type.includes("text/html") && response.status === 200 && length <= MAX_HTML_BYTES) {
        const html = Buffer.from(await response.arrayBuffer()).toString("utf8");
        // Straight after <head>, ahead of anything the archive's page loads.
        const head = /<head[^>]*>/i.exec(html);
        const at = head ? head.index + head[0].length : 0;
        return reply.send(html.slice(0, at) + BRIDGE + MARKS + html.slice(at));
      }
      if (length) reply.header("content-length", length);
      return reply.send(Readable.fromWeb(response.body as never));
    },
  });
}
