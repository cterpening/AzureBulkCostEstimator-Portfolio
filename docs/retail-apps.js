// Microsoft retail metadata. Prices and request payloads stay outside the catalog.
(()=>{
  "use strict";
  // Exact regional primary Consumption selectors observed in eastus.
  // https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
  const rules = [];
  function group(service, apiService, product, unit, apiUnit) {
    return (sku, apiSku, meter, multiplier) => {
      const rule = {service, sku, unit, apiService, product, apiSku, meter, apiUnit};
      if (multiplier) rule.multiplier = multiplier;
      rules.push(Object.freeze(rule));
    };
  }

  // Require an explicit Linux plan. Short names such as P1v3 alone do not
  // distinguish OS, and the API spells SKU and meter differently by generation.
  // https://azure.microsoft.com/en-us/pricing/details/app-service/linux/
  for (const [plan, skus, suffix] of [
    ["Basic", ["B1", "B2", "B3"], ""],
    ["Standard", ["S1", "S2", "S3"], " App"],
    ["Premium v2", ["P1 v2", "P2 v2", "P3 v2"], " App"],
    ["Premium v3", ["P0v3", "P1 v3", "P2 v3", "P3 v3", "P1mv3", "P2mv3", "P3mv3", "P4mv3", "P5mv3"], " App"],
    ["Premium v4", ["P0v4", "P1v4", "P2v4", "P3v4", "P1mv4", "P2mv4", "P3mv4", "P4mv4", "P5mv4"], ""]
  ]) {
    const app = group("App Service", "Azure App Service", `Azure App Service ${plan} Plan - Linux`, "instance-hour", "1 Hour");
    for (const apiSku of skus) app("Linux " + apiSku.replace(" ", ""), apiSku, apiSku + suffix);
  }

  // The baseline is charged separately from both count and execution time.
  // On Demand includes tiers and must not borrow an Always Ready rate.
  // https://azure.microsoft.com/en-us/pricing/details/functions/
  const flex = (unit, apiUnit) => group("Functions", "Functions", "Flex Consumption", unit, apiUnit);
  const running = "Flex Always Ready (add baseline separately)";
  flex("million executions", "10")(running, "Always Ready", "Always Ready Total Executions", 100000);
  const duration = flex("GB-second", "1 GB Second");
  duration(running, "Always Ready", "Always Ready Execution Time");
  flex("baseline GB-second", "1 GB Second")("Flex Always Ready baseline", "Always Ready", "Always Ready Baseline");

  // https://azure.microsoft.com/en-us/pricing/details/logic-apps/
  // A Standard plan is provisioned separately from workflows using it.
  const logic = (unit, apiUnit) => group("Logic Apps", "Logic Apps", "Logic Apps", unit, apiUnit);
  logic("vCPU-hour", "1 Hour")("Standard plan", "Standard", "Standard vCPU Duration");
  logic("GiB-hour", "1 GiB Hour")("Standard plan", "Standard", "Standard Memory Duration");
  logic("standard connector call", "1")("Standard connector", "Connectors", "Connectors Standard Connector Actions");
  logic("enterprise connector call", "1")("Enterprise connector", "Connectors", "Connectors Enterprise Connector Actions");
  logic("GB-month retained", "1 GB/Month")("Connector data retention", "Connectors", "Connectors Data Retention");

  // Standard workflows meter their own storage account. Match only a
  // named storage SKU and billed operation, never executions or retention.
  // https://learn.microsoft.com/en-us/azure/logic-apps/estimate-storage-costs
  const capacity = "GB-month of workflow storage", operations = "10K storage operations";
  function storage(sku, product, productId, apiSku, meter, unit, usageNote, flags={}) {
    rules.push(Object.freeze({service:"Logic Apps", sku, unit, apiService:"Storage", product,
      productId, apiSku, meter, apiUnit:unit===capacity?"1 GB/Month":"10K", usageNote, ...flags}));
  }
  const copies = ["LRS", "ZRS", "GRS", "RA-GRS", "GZRS", "RA-GZRS"];
  // https://azure.microsoft.com/en-us/pricing/details/storage/queues/
  for (const copy of copies) {
    const sku = "Workflow queues GPv2 "+copy;
    function queue(suffix, meter, unit, note, flags) {
      storage(sku+suffix, "Queues v2", "DZH318Z0BNZ4", "Standard "+copy, meter, unit, note, flags);
    }
    queue("", copy+" Data Stored", capacity, "Use queue message storage only. Check "+copy+
      " redundancy, replication transfers and any separate operations.", copy.includes("Z")?{}:{regionalPair:true});
    if (!copy.includes("GZRS")) {
      queue(" Class 1", copy.replace("RA-","")+" Class 1 Operations", operations,
        "Use billed Class 1 queue operations divided by 10,000. Include writes such as PutMessage. Exclude Class 2 and additional I/O.",
        copy==="RA-GRS"?{regionalPair:true, sharedSku:"Standard GRS"}:{});
    }
    const base = copy.includes("Z")?"ZRS":"LRS";
    queue(" Class 2", (base==="ZRS"?"ZRS ":"")+"Class 2 Operations", operations,
      "Use billed Class 2 queue operations divided by 10,000. Exclude Class 1 and additional I/O.",
      copy===base?{}:{regionalPair:true, sharedSku:"Standard "+base});
  }

  // https://azure.microsoft.com/en-us/pricing/details/storage/tables/
  // Account-scoped keys have different meter names and rates. Their
  // existing Table Storage rows may be linked separately under review.
  for (const copy of copies) {
    const sku = "Workflow tables Standard "+copy;
    function table(suffix, meter, unit, note, flags) {
      storage(sku+suffix, "Tables", "DZH318Z0BNZ5", "Standard "+copy, meter, unit, note, flags);
    }
    table("", copy+" Data Stored", capacity, "Use average table storage with service-scoped keys only. For account-scoped keys link Table Storage.",
      copy.includes("Z")?{}:{regionalPair:true});
    for (const op of ["Read","Scan","Write","Batch Write","List","Delete"]) {
      const write=op.endsWith("Write");
      if (write && copy==="RA-GZRS") continue;
      const region = write && copy.includes("G") ? copy.replace("RA-","")+" " : "";
      const shared = (["Read","Scan","Delete"].includes(op) && copy!=="LRS") ||
        (write && (copy==="ZRS" || copy==="RA-GRS"));
      const flags = shared ? {regionalPair:true, sharedSku:"Standard "+(write && copy==="RA-GRS"?"GRS":"LRS")} :
        op!=="List" && !region.includes("GZRS") ? {regionalPair:true} : {};
      table(" "+op.toLowerCase(), region+op+" Operations", operations,
        "Use service-scoped keys only. Divide billed "+op.toLowerCase()+" transactions by 10,000. Keep other operation classes separate.", flags);
    }
  }

  // https://azure.microsoft.com/en-us/pricing/details/storage/blobs/
  // Hot GPv2, flat namespace. API breakpoints are 50 and 500 binary TB.
  const blobPrimary = Object.freeze({name:"Blob Storage",id:"DZH318Z0BNZJ"});
  const thresholds = Object.freeze([51200,512000]);
  for (const copy of copies) {
    const apiSku = "Hot "+copy;
    const sku = "Workflow blobs GPv2 "+apiSku;
    const flags = copy.includes("Z") ? {} : {primaryProduct:blobPrimary};
    function blob(suffix, meter, unit, note, options) {
      storage(sku+suffix, "General Block Blob v2", "DZH318Z0BPH7", apiSku, meter, unit, note, options);
    }
    blob("", apiSku+" Data Stored", capacity, "Use flat-namespace Hot GPv2 GB-months. Group all usage sharing these bands, including other workloads. If existing usage is unknown, verify a quote.", {...flags, thresholds, sharedVolume:apiSku+" Data Stored"});
    if (copy==="LRS" || copy==="ZRS") {
      blob(" read", (copy==="LRS"?"Hot":apiSku)+" Read Operations", operations,
        "Use only billed flat-namespace GPv2 Hot reads divided by 10,000. Exclude writes and list operations.", flags);
    }
    if (!copy.startsWith("RA-")) {
      blob(" write", apiSku+" Write Operations", operations,
        "Use only billed flat-namespace GPv2 Hot writes divided by 10,000. Check separate list and other operations.", flags);
    }
  }

  // https://azure.microsoft.com/en-us/pricing/details/storage/files/
  // Transaction optimized pay-as-you-go shares, not provisioned shares.
  for (const copy of ["LRS","GRS"]) {
    const sku = "Workflow files transaction optimized "+copy;
    function file(suffix, meter, unit, note, flags) {
      storage(sku+suffix, "Files", "DZH318Z0BP0B", "Standard "+copy, meter, unit, note,
        {regionalPair:true,...flags});
    }
    file("", copy+" Data Stored", capacity,
      "Use billed GB-months for the transaction optimized pay-as-you-go share only. Check snapshots and soft-deleted data separately.");
    for (const op of ["Write","List","Read"]) {
      const shared = op!=="Write" && copy!=="LRS";
      file(" "+op.toLowerCase(), (op==="Write"?copy+" ":"")+op+" Operations", operations,
        "Use billed "+op.toLowerCase()+" transactions divided by 10,000 for transaction optimized files. Include other classes separately.",
        shared?{sharedSku:"Standard LRS"}:{});
    }
  }

  // Match only the explicitly selected CC SKU. The default dedicated tier
  // is a separate meter even when the size matches.
  // https://azure.microsoft.com/en-us/pricing/details/search/
  const search = group("AI Search", "Azure Cognitive Search", "Azure AI Search", "search unit-hour", "1 Hour");
  for (const tier of ["Basic", "Standard S1", "Standard S2", "Standard S3", "Storage Optimized L1", "Storage Optimized L2"]) {
    search(tier + " CC", tier + " CC", tier + " CC Unit");
  }
  const semantic = group("AI Search", "Azure Cognitive Search", "Azure AI Search", "1K semantic requests", "1K");
  semantic("Semantic ranker", "Semantic Ranker", "Semantic Ranker queries");

  // Managed hosted sessions. Both API units say 1 Hour. The meter name
  // distinguishes allocated vCPU-hours from GiB-hours. Exclude AKS meters.
  // https://learn.microsoft.com/en-us/azure/ai-foundry/agents/concepts/hosted-agents#pricing
  // https://azure.microsoft.com/en-us/pricing/details/foundry-agent-service/
  const agent = unit => group("Foundry Agent Service", "Foundry Tools", "Foundry Agents", unit, "1 Hour");
  agent("vCPU-hour")("Hosted agent CPU", "Hosted", "Hosted vCPU Usage");
  agent("GiB-hour")("Hosted agent memory", "Hosted", "Hosted Memory Usage");

  // https://azure.microsoft.com/en-us/pricing/details/document-intelligence/
  // https://azure.microsoft.com/en-us/pricing/details/content-understanding/
  // https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/faq
  const forms = group("AI Document Intelligence", "Foundry Tools", "Form Recognizer", "1K pages", "1K");
  forms("S0 prebuilt invoice", "S0", "S0 Pre-built Pages");
  const extract = group("AI Content Understanding", "Foundry Tools", "Azure Content Understanding", "1K pages", "1K");
  extract("Standard document extraction", "Doc Content Extraction Standard", "Doc Content Extraction Standard Pages");

  // These are audio-only input minutes. A video preset needs its own row.
  // https://azure.microsoft.com/en-us/pricing/details/video-indexer/
  const audio = group("AI Video Indexer", "Foundry Tools", "Azure Video Indexer", "audio indexing input minute", "1");
  for (const preset of ["Basic Audio Indexing Analysis", "Standard Audio Analysis", "Advanced Audio Indexing Analysis"]) {
    audio(preset, preset, preset + " Input Content Minutes");
  }

  // https://azure.microsoft.com/en-us/pricing/details/iot-hub/
  const updates = unit => group("Device Update for IoT Hub", "IoT Hub", "Device Update for IoT Hub", unit, "1 Month");
  updates("device-month")("Standard device charge", "Standard", "Standard 1 Device Unit");
  updates("instance-month")("Standard instance charge", "Standard", "Standard 1 DU instance");

  // https://azure.microsoft.com/en-us/pricing/details/digital-twins/
  // 1,000 batches of 1K per million operations. Messages and query units
  // share the SKU but have distinct meters.
  const twins = unit => group("Digital Twins", "Digital Twins", "Digital Twins", unit, "1K");
  twins("million operations")("Twin operations", "Standard", "Standard Operations", 1000);
  twins("1K messages")("Standard messages", "Standard", "Standard Message");
  twins("1K query units")("Standard query units", "Standard", "Standard Query Units");

  globalThis.RetailApps = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailApps;
})();
