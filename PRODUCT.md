# Brand Hub

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Brand owners and people managing multiple brands, including users managing clients.
The initial operator is Alessandro Bertoletti; the product must support other
users and clients rather than encode his accounts or brands as defaults.

## Product Purpose

Manage a brand's identity, materials, social presences and content in one place.
Reduce repeated data entry and manual preparation when setting up or maintaining
channels. Postiz supplies scheduling and publishing.

## Positioning

The brand is the reusable source of identity and materials across platforms.
Users may start with existing social access: discover channels, associate them
with existing brands or create new brands, and fill gaps in their presence.

## Operating Context

The initial real-world pilot is GeoPieno, using information and its official logo
from geopieno.it. Other brands include DotBrawl and Keepify. These are user data,
never product defaults. The app is deployed on Railway with modest resources.
Google login identifies Hub users; social OAuth grants separately authorize
management of channels. Each workspace's data and credentials must be isolated.

## Capabilities and Constraints

- Brand identity, private materials, channel associations and editorial variants.
- Meta and Google connections and discovery; further platforms are planned.
- Connections landing page groups credentials by platform. Each credential shows
  its identity and its accessible channels, with the associated brand per channel.
- Refresh acts on a specific credential. Adding or expanding an OAuth grant may
  still require provider consent; refresh must not promise access to ungranted channels.
- Existing brands retain their identity and materials when channels are imported.
- A provider container or a shared account name is not necessarily one brand.
- Brand suggestions require a user's choice. Repeated discovery must not duplicate
  credentials, channels or brands. Discovery alone must not publish content.
- Channel creation is automated only where supported. Otherwise guide the minimum
  provider steps and resume in Hub. A brand channel must not replace a user's identity.
- YouTube description and banner updates exist; public avatar write API is unavailable.
- Editorial variants currently transfer to Postiz by copying; automatic publishing
  integration of these drafts is not yet implemented.
- Google Search Console provides organic search performance, goals by intent and
  individual index inspections. Google Analytics 4 reports website traffic and key
  events separately. The dashboard, MCP and CLI use the same site and brand checks.
  A search query cannot be attributed to an individual GA4 conversion.
- Trash with restore and a separate permanent purge. Archive for channels and
  unused brands. Published posts and required evidence are never erased.
- Calendar, publishing and MCP remain enabled; internal Postiz AI agents/chat disabled.

## Brand Commitments

Brand Hub is the working product name. The final name and identity remain open.
Italian is the current interface and collaboration language. Use direct task labels,
clear states and factual explanations. Do not privilege YouTube in general screens.

## Evidence on Hand

Implementation: deploy/railway/hub/. Product and deployment notes:
deploy/railway/hub/README.md. Real pilot assets and screenshots: artifacts/geopieno/
and artifacts/brand-hub/. No fabricated clients, testimonials or success metrics.

## Product Principles

1. Collect brand information once and reuse it across channels.
2. Show credentials, channels and brand assignments as distinct relationships.
3. Reduce manual work while respecting provider permissions and real API limits.
4. Make connected, missing, expired and unauthorized states unambiguous.
5. Keep the product generic and isolate each workspace's data.

## Open Decisions

Public availability, pricing and client collaboration roles are not yet decided.
Final product naming and public branding are not yet settled.
