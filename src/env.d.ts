/// <reference types="astro/client" />
/// <reference path="../.cloudflare/types/index.d.ts" />

declare namespace App {
  interface Locals {
    user: import('./server/auth').User | null;
  }
}
