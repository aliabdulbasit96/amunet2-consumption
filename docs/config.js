/* =====================================================================
   AMUNET II – CONSUMPTION TRACKING SYSTEM
   CONFIGURATION FILE  (the ONLY file you edit for day-to-day changes)
   ---------------------------------------------------------------------
   • Add a subcontractor  -> add one line in "companies" below
                             (+ one row in Companies.xlsx with its access code)
   • Change limits/rules  -> edit "rules"
   • Go live              -> paste your Cloudflare Worker URL in "apiBase"
   • Companies            -> managed on the review page (admin.html) once live;
                             the list below is only used in DEMO mode.
   Leave apiBase empty to run in DEMO mode (nothing is sent).
   ===================================================================== */

window.AMN2_CONFIG = {
  project: {
    name: "Amunet II Wind Farm",
    capacity: "500 MW",
    code: "AMN2",
    epc: "POWERCHINA",
    country: "Egypt",
    contactEmail: "",          // e.g. env team mailbox shown in the footer (optional)
    projectStartDate: "2026-01-01" // entries dated before this are rejected
  },

  // Logos shown in the header (put the image files in the "assets" folder)
  branding: {
    leftLogo:  { src: "assets/amunet-logo.png",     alt: "Amunet" },
    rightLogo: { src: "assets/powerchina-logo.png", alt: "POWERCHINA" }
  },

  // Cloudflare Worker URL, e.g. "https://amn2-api.yourname.workers.dev". Empty = demo mode.
  apiBase: "",

  // Default parent folder suggested on the review page when adding a subcontractor
  defaultCompanyFolderRoot: "/Amunet II/3- Consumption/Subcontractors",

  // ---------------------------------------------------------------
  // COMPANIES – code must be unique, short, no spaces (used in folder
  // names, reference IDs and the registers). Set active:false to close
  // a subcontractor without losing its history.
  // ---------------------------------------------------------------
  companies: [
    { code: "PCH",   name: "POWERCHINA (EPC Contractor)",        active: true },
    { code: "SUB01", name: "Subcontractor 01 – replace with name", active: true },
    { code: "SUB02", name: "Subcontractor 02 – replace with name", active: true },
    { code: "SUB03", name: "Subcontractor 03 – replace with name", active: true }
  ],

  // ---------------------------------------------------------------
  // STREAMS – one register workbook and one sub-folder (inside each company folder) each.
  // stdUnit = unit the register totals in. Conversion 1 m3 = 1000 L.
  // maxPerEntry = plausibility ceiling (in stdUnit); above it the
  // submitter must tick a confirmation and explain in Remarks.
  // ---------------------------------------------------------------
  streams: [
    {
      code: "DSL", name: "Diesel", ar: "سولار / ديزل",
      icon: "fuel", color: "#B45309",
      stdUnit: "L", units: ["L", "m3"], maxPerEntry: 40000,
      extraFields: [
        { id: "useCategory", label: "Use / equipment fed", ar: "الاستخدام / المعدة",
          type: "select", required: true,
          options: ["Generators", "Heavy plant & cranes", "Light vehicles", "Batching plant", "Mixed / site fuel tank", "Other"] }
      ]
    },
    {
      code: "DRW", name: "Drinking Water", ar: "مياه شرب",
      icon: "bottle", color: "#0369A1",
      stdUnit: "m3", units: ["m3", "L"], maxPerEntry: 50,
      extraFields: [
        { id: "supplyType", label: "Supply type", ar: "نوع التوريد",
          type: "select", required: true,
          options: ["Bottled water (small bottles)", "Gallons / dispenser bottles", "Drinking-water tanker", "Other"] }
      ]
    },
    {
      code: "CNW", name: "Construction Water", ar: "مياه إنشاءات",
      icon: "crane", color: "#4D7C0F",
      stdUnit: "m3", units: ["m3", "L"], maxPerEntry: 500,
      extraFields: [
        { id: "useCategory", label: "Use", ar: "الاستخدام",
          type: "select", required: true,
          options: ["Concrete / batching", "Dust suppression", "Compaction / earthworks", "Curing", "Other"] },
        { id: "waterSource", label: "Water source", ar: "مصدر المياه",
          type: "text", required: true, placeholder: "e.g. licensed tanker / treated water / desalination" }
      ]
    },
    {
      code: "TLW", name: "Toilet Water", ar: "مياه دورات المياه",
      icon: "toilet", color: "#7C3AED",
      stdUnit: "m3", units: ["m3", "L"], maxPerEntry: 100,
      extraFields: [
        { id: "location", label: "Facility / camp location", ar: "موقع دورات المياه / المعسكر",
          type: "text", required: true, placeholder: "e.g. Main camp – block B / WTG area 3 portable toilets" }
      ]
    }
  ],

  // ---------------------------------------------------------------
  // VALIDATION RULES
  // ---------------------------------------------------------------
  rules: {
    maxFileMB: 8,                 // per file
    maxFiles: 3,                  // invoice/manifest + up to 2 supporting docs
    allowedFileTypes: ["application/pdf", "image/jpeg", "image/png"],
    maxBackdateDays: 31           // older entries rejected – contact env team
  }
};
