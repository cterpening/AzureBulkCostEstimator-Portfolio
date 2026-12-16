// Primary Consumption offers verified for East US or explicitly Global.
// Store only public meter identifiers and unit conversions. The retail
// response must still match every dimension and tier for the chosen region.
// https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices
(() => {
  "use strict";
  const rules = [];
  function tools(service, product, global = false) {
    return (sku, unit, apiSku, meter, apiUnit, options = {}) => {
      const rule = {service, sku, unit, apiService:"Foundry Tools", product, apiSku, meter, apiUnit};
      if (global) rule.global = true;
      if (options.multiplier) rule.multiplier = options.multiplier;
      for (const key of ["productId","sharedVolume","pooled","usageNote"]) {
        if (options[key]) rule[key] = options[key];
      }
      if (options.thresholds) rule.thresholds = Object.freeze(options.thresholds);
      rules.push(Object.freeze(rule));
    };
  }

  // https://azure.microsoft.com/en-us/pricing/details/azure-openai/
  // https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/deployment-types
  // https://learn.microsoft.com/en-us/azure/foundry/concepts/model-lifecycle-retirement
  // https://learn.microsoft.com/en-us/azure/foundry/openai/how-to/prompt-caching
  // "Global Standard" describes the deployment. These meters still need
  // the resource's ARM region. Keep the version and deployment identical
  // across the three roles. Subtract cache reads from gross prompt usage.
  // No Batch, Priority, Flex, fine-tuned or separate cache-write meters.
  function tokens(service, sku, unit, product, apiSku, apiUnit) {
    const meter = apiSku + (apiUnit === "1K" ? " Tokens" : " 1M Tokens");
    const rule = {service, sku, unit, apiService:"Foundry Models", product, apiSku, meter, apiUnit};
    if (apiUnit === "1K") rule.multiplier = 1000;
    rules.push(Object.freeze(rule));
  }
  const roles = ["million uncached input tokens", "million cached input tokens", "million output tokens"];
  function textModel(sku, product, apiUnit, skus) {
    roles.forEach((unit, i) => tokens("OpenAI", sku, unit, product, skus[i], apiUnit));
  }
  const global = " Global Standard";
  const zone = " Data Zone Standard";
  const regional = " Regional Standard";
  function gpt5(sku, prefix, location, spellings = ["inp", "cd inp", "opt"]) {
    textModel(sku, "Azure OpenAI GPT5", "1M", spellings.map(role => prefix + " " + role + " " + location));
  }
  // Choose the context class billed for each request before aggregating
  // tokens. These are separate meters, not a monthly volume discount.
  for (const [deployment, location] of [[global, "Gl"], [zone, "Dz"]]) {
    gpt5("gpt-5.5 2026-04-24" + deployment + " (short context)", "5.5 ShortCo", location);
    gpt5("gpt-5.5 2026-04-24" + deployment + " (long context)", "5.5 LongCo", location);
    gpt5("gpt-5.4 2026-03-05" + deployment + " (context below 272K)", "5.4", location);
  }
  gpt5("gpt-5.4 2026-03-05" + global + " (context above 272K)", "5.4 longco", "Gl");
  for (const variant of ["mini", "nano"]) {
    gpt5("gpt-5.4-" + variant + " 2026-03-17" + global, "5.4 " + variant, "Gl", ["Inp", "cd Inp", "Opt"]);
  }
  gpt5("gpt-5.3-codex 2026-02-24" + global, "5.3 codex", "Gl");
  gpt5("gpt-5.2 2025-12-11" + global, "GPT 5.2", "Gl");
  gpt5("gpt-5.1 2025-11-13" + zone, "GPT 5.1", "Dz");
  gpt5("gpt-5.1-codex 2025-11-13" + global, "5.1 codex", "Gl");
  gpt5("gpt-5.1-codex-mini 2025-11-13" + global, "5.1 codex mini", "Gl");
  const original5 = ["Inpt", "cchd Inpt", "outpt"];
  gpt5("gpt-5 2025-08-07" + zone, "GPT 5", "DZone", original5);
  gpt5("gpt-5-mini 2025-08-07" + global, "GPT 5 Mini", "Glbl", original5);
  gpt5("gpt-5-nano 2025-08-07" + global, "GPT 5 Nano", "Glbl", original5);

  // Older deployments use thousand-token packs. This is a precise
  // conversion of the selected role's meter, never a price fallback.
  for (const [deployment, location] of [[global, "glbl"], [regional, "regnl"]]) {
    for (const size of ["", " mini", " nano"]) {
      textModel("gpt-4.1" + size.replace(" ", "-") + " 2025-04-14" + deployment, "Azure OpenAI", "1K",
        ["Inp", "cached Inp", "Outp"].map(role => "gpt 4.1" + size + " " + role + " " + location));
    }
    for (const [name, stem] of [["gpt-4o 2024-08-06", "gpt-4o-0806"], ["gpt-4o-mini 2024-07-18", "gpt-4o-mini-0718"]]) {
      textModel(name + deployment, "Azure OpenAI", "1K", [
        stem + "-Inp-" + location, stem.replaceAll("-", " ") + " cached Inp " + location, stem + "-Outp-" + location
      ]);
    }
  }
  textModel("gpt-4.1-nano 2025-04-14" + zone, "Azure OpenAI", "1K",
    ["gpt 4.1 nano Inp Data Zone", "gpt 4.1 nano cached Inp DZone", "gpt 4.1 nano Outp Data Zone"]);
  for (const [name, stem] of [
    ["gpt-4o 2024-11-20", "gpt 4o 1120"], ["gpt-4o 2024-08-06", "gpt 4o 0806"],
    ["gpt-4o-mini 2024-07-18", "gpt 4o mini 0718"]
  ]) textModel(name + zone, "Azure OpenAI", "1K", ["Inp", "cached Inp", "Outp"].map(role => stem + " " + role + " Data Zone"));

  // https://learn.microsoft.com/en-us/azure/foundry/foundry-models/concepts/models-sold-directly-by-azure-region-availability
  // https://learn.microsoft.com/en-us/azure/ai-services/content-understanding/service-limits
  // https://learn.microsoft.com/en-us/azure/ai-services/content-understanding/pricing-explainer
  // Token charges belong to the linked Foundry deployment. Match its
  // version and Global Standard deployment region for each role.
  // Microsoft lists fewer deployment locations than its public price table.
  const unavailable = Object.freeze([
    "australiacentral","australiacentral2","australiasoutheast","austriaeast","belgiumcentral",
    "brazilsoutheast","centralindia","chilecentral","denmarkeast","eastasia",
    "francesouth","germanynorth","indiasouthcentral","indonesiacentral","israelcentral",
    "japanwest","koreasouth","malaysiawest","mexicocentral","newzealandnorth",
    "northeurope","norwaywest","qatarcentral","saudiarabiaeast","southafricawest",
    "southeastasia3","taiwannorth","uaecentral","ukwest","westcentralus",
    "westindia","westus2"
  ]);
  const unavailable41 = Object.freeze([...unavailable,"canadacentral","switzerlandwest"]);
  const linkedUnits = ["million model input tokens","million cached model input tokens","million model output tokens"];
  for (const offer of rules.filter(r=>r.service==="OpenAI" && r.sku.endsWith(global) &&
      /^(gpt-4\.1(-mini|-nano)? 2025-04-14|gpt-5\.2 2025-12-11) /.test(r.sku))) {
    const newer=offer.apiUnit==="1M";
    rules.push(Object.freeze({...offer,service:"AI Content Understanding",
      productId:newer?"DZH318Z0T9WD":"DZH318Z0HHG7",unit:linkedUnits[roles.indexOf(offer.unit)],
      blockedRegions:newer?unavailable:unavailable41,
      usageNote:"Use the linked Foundry model region and Global Standard deployment version. "+
        "Subtract cache reads from input once. Exclude usage already priced on OpenAI rows."
    }));
  }

  // Example embeddings are an independent linked model charge. Count
  // only measured embedding usage, never contextualization tokens.
  for (const size of ["small", "large"]) {
    tokens("AI Content Understanding", "text-embedding-3-" + size + " v1" + global,
      "million embedding tokens", "Azure OpenAI", "text-embedding-3-" + size + "-glbl", "1K");
  }

  // https://azure.microsoft.com/en-us/pricing/details/speech/
  // Real-time enhancements use the same flat rate per enabled feature.
  // Batch includes language ID and diarization. Never add those hours twice.
  const speech = tools("AI Speech", "Azure Speech", true);
  speech("Standard real-time transcription", "audio hour", "S1", "S1 Speech To Text", "1 Hour");
  speech("Standard batch transcription (REST 3.2 or later)", "audio hour", "S1", "S1 Speech to Text Batch", "1 Hour");
  speech("Standard fast transcription (REST 2024-11-15 or later)", "audio hour", "Fast Transcription",
    "Fast Transcription Speech To Text", "1 Hour");
  speech("Custom real-time transcription", "audio hour", "S1", "S1 Custom Speech To Text", "1 Hour");
  speech("Custom batch transcription", "audio hour", "S1", "S1 Custom Speech to Text Batch", "1 Hour");
  for (const [label, unit] of [
    ["Speaker diarization", "diarization audio hour"],
    ["Continuous language identification", "language ID audio hour"],
    ["Pronunciation assessment prosody", "prosody audio hour"]
  ]) speech(label + " (real-time add-on)", unit, "S1", "S1 Speech to Text Enhanced Feature Audio", "1 Hour");
  speech("S1 neural voice", "million synthesized characters", "S1", "S1 Neural Text To Speech Characters", "1M");
  speech("Neural HD voice", "million synthesized characters", "Neural HD Text to Speech",
    "Neural HD Text to Speech Characters", "1M");

  // https://azure.microsoft.com/en-us/pricing/details/translator/
  // S1 web PAYG only. Each document image consumes at least one image
  // unit, with another unit for each additional started 500 characters.
  const translator = tools("AI Translator", "Azure Translator", true);
  translator("S1 standard text translation", "million characters", "S1 Standard", "S1 Standard Characters", "1M");
  translator("S1 document translation", "million document characters", "S1 Document", "S1 Document Characters", "1M");
  translator("S1 document images", "1K translated image units", "S1 Image", "S1 Image Images", "1K");

  // https://azure.microsoft.com/en-us/pricing/details/content-safety/
  // Each standalone Standard text operation uses the same 1K-record price.
  // Only count separately billed checks, excluding bundled safety filters.
  const safety = tools("AI Content Safety", "Content Safety", true);
  for (const [sku, unit] of [
    ["Standard text analysis", "1K text records"],
    ["Standard Prompt Shields", "1K prompt shield records"],
    ["Standard groundedness detection", "1K groundedness records"],
    ["Standard protected material detection", "1K protected material records"]
  ]) safety(sku, unit, "Standard", "Standard Text Records", "1K");
  safety("Standard image analysis", "1K analyzed images", "Standard", "Standard Images", "1K");

  // https://azure.microsoft.com/en-us/pricing/details/computer-vision/
  // The breakpoints below count thousands of billable operations, not
  // images. Keep the two monthly pricing groups independent.
  const vision = tools("AI Vision", "Azure Vision", true);
  vision("S1 Group 1 image analysis", "1K transactions", "Image Analysis Group 1",
    "Image Analysis Group 1 Transactions", "1K", {thresholds:[1000, 10000, 100000]});
  vision("S1 Group 2 captions, descriptions and Read", "1K Group 2 transactions", "Image Analysis Group 2",
    "Image Analysis Group 2 Transactions", "1K", {thresholds:[1000]});
  vision("S1 image embeddings", "1K image embedding transactions", "Vectorize Image", "Vectorize Image Transactions", "1K");
  vision("S1 text embeddings", "1K text embedding transactions", "Vectorize Text", "Vectorize Text Transactions", "1K");

  // https://azure.microsoft.com/en-us/pricing/details/language/
  // https://learn.microsoft.com/en-us/azure/ai-services/language-service/concepts/use-asynchronously
  // Five features share a single Standard web meter. The original pooled
  // selector remains available for inventories already combined upstream.
  // The Free web tier is a separate offer, not a Standard discount.
  const language = tools("AI Language", "Azure Language", true);
  const languageProduct = "DZH318Z0BQL9";
  for (const [sku,unit,note,pooled] of [
    ["Standard sentiment analysis", "1K text records", "Count records analyzed for sentiment."],
    ["Standard key phrase extraction", "1K key phrase records", "Count records analyzed for key phrases."],
    ["Standard language detection", "1K language detection records", "Count records submitted to detect language."],
    ["Standard named entity recognition", "1K entity recognition records", "Exclude custom recognition."],
    ["Standard PII detection", "1K PII records", "Exclude document redaction billed by page."],
    ["Standard pooled sentiment, key phrases, language detection, entities and PII", "1K text records",
      "Enter one combined volume. Exclude separately itemized features.", true]
  ]) {
    language(sku, unit, "Standard", "Standard Text Records", "1K", {
      productId:languageProduct, thresholds:[500,2500,10000], sharedVolume:"Standard Text Records",
      ...(pooled?{pooled}:{}),
      usageNote:note+" Count each started 1,000 characters per document per feature. Divide records by 1,000. "+
        "Keep one monthly pricing group per billing scope. Summaries are separate."
    });
  }
  language("Standard summaries (input plus output)", "1K summarization records", "Standard",
    "Standard Summarization Text Records", "1K", {
      productId:languageProduct,
      usageNote:"Combine the input and output of each summary before rounding up to 1,000-character records. Divide total records by 1,000. Keep outside the shared text group."
    });

  // https://azure.microsoft.com/en-us/pricing/details/document-intelligence/
  // Keep the Azure Document Intelligence product distinct from the
  // Form Recognizer product. Only one of the alternatives applies per pass.
  const documents = tools("AI Document Intelligence", "Azure Document Intelligence");
  documents("S0 Read", "1K pages", "S0", "S0 Read Pages", "1K", {thresholds:[1000]});
  documents("S0 batch Read", "1K pages", "S0", "S0 Batch Read Pages", "1K", {thresholds:[1000]});
  documents("S0 Azure Document Intelligence prebuilt", "1K pages", "S0", "S0 Pre-built Pages", "1K");
  documents("S0 premium add-on", "1K add-on pages", "S0", "S0 Add-on for Pages", "1K");
  for (const [model, meter] of [
    ["prebuilt", "Pre-built"], ["custom extraction", "Custom Extraction"],
    ["custom generative extraction", "Custom Generative"], ["classification", "Document Classifier"]
  ]) documents("S0 batch " + model, "1K pages", "S0", "S0 Batch " + meter + " Pages", "1K");
  documents("S0 batch premium add-on", "1K add-on pages", "S0", "S0 Batch Add-On Pages", "1K");
  documents("S0 batch query fields", "1K query field pages", "S0", "S0 Batch Pages for Query Fields", "1K");
  const globalDocs = tools("AI Document Intelligence", "Azure Document Intelligence", true);
  globalDocs("S0 query fields", "1K query field pages", "S0", "S0 pages for query fields", "1K");
  globalDocs("S0 custom generative extraction", "1K pages", "S0", "S0 Custom Generative Pages", "1K");
  globalDocs("S0 classification", "1K pages", "S0", "S0 pages for doc classifier", "1K");

  // https://azure.microsoft.com/en-us/pricing/details/content-understanding/
  // Extraction, context processing and linked model use are separate charges.
  // Only one extraction class and one contextualization level apply per pass.
  const content = tools("AI Content Understanding", "Azure Content Understanding");
  for (const [label, apiSku] of [
    ["Basic", "Doc Content Extraction Basic"], ["Minimal", "Doc Content Extraction Min"],
    ["Sync minimal (preview)", "Doc Content Extraction Sync Min"],
    ["Sync basic (preview)", "Doc Co Extr Sync Basic"], ["Sync standard (preview)", "Doc Co Extr Sync Standard"]
  ]) content(label + " document extraction", "1K pages", apiSku, apiSku + " Pages", "1K");
  for (const [label, apiSku] of [
    ["Standard contextualization", "Std Contextualization"], ["Advanced contextualization (preview)", "Adv Contextual"]
  ]) content(label, "million context tokens", apiSku, apiSku + " Tokens", "1K", {multiplier:1000});

  // https://azure.microsoft.com/en-us/pricing/details/video-indexer/
  // The API unit is a count of input minutes. A combined indexing job
  // consumes both the video and the audio presets selected for that job.
  const video = tools("AI Video Indexer", "Azure Video Indexer");
  for (const preset of ["Basic", "Standard", "Advanced"]) {
    const apiSku = preset + " Video Indexing Analysis";
    video(preset + " video indexing", "input minute", apiSku, apiSku + " Input Content Minutes", "1");
  }
  video("Standard Audio Indexing Analysis", "audio indexing input minute", "Standard Audio Indexing Analysis",
    "Standard Audio Indexing Analysis Input Content Minutes", "1");
  video("Video modification", "modification input minute", "Video Modification", "Video Modification Input Content Minutes", "1");

  globalThis.RetailIntelligence = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailIntelligence;
})();
