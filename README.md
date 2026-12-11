# Amunet II – Consumption Tracking System

POWERCHINA and subcontractors report **diesel, drinking water, construction water and toilet water** deliveries with the invoice/manifest attached. Each invoice gets a serial number and is filed automatically in your OneDrive as `<company>/<stream>/<year>/<MM - Month>/`. Four Excel registers in the Aqua/Southwind format are rebuilt automatically after every entry and every review.

```
docs/      → the website (GitHub Pages source = /docs): form index.html, review page admin.html, config.js, logos
worker/    → worker.js – paste into a Cloudflare Worker (API + database)
tools/     → publish_registers.py – builds the registers (run by GitHub Actions)
.github/   → workflows/build-registers.yml – automatic register rebuild
guide/     → SETUP_GUIDE.md – one-time setup, daily operation, audit sharing
```

Start with [guide/SETUP_GUIDE.md](guide/SETUP_GUIDE.md).
