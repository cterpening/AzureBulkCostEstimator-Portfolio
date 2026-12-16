// Optional charges for the selected starting offer only. All prices, inputs
// and allowances come from the user's own quote or metered usage.
(() => {
  "use strict";

  function meter(label, unit, hint, service) {
    return Object.freeze(service ? {label, unit, hint, service} : {label, unit, hint});
  }

  function guide(path, scope, extras, count) {
    const entry = {source: "https://azure.microsoft.com/en-us/pricing/details/" + path + "/",
      scope, extras: Object.freeze(extras)};
    if (count) entry.count = count;
    return Object.freeze(entry);
  }

  const charges = {
    __proto__: null,

    "AI Document Intelligence": guide("document-intelligence",
      "Use the S0 prebuilt invoice quote per 1,000 analyzed pages. Split batch, custom and commitment pricing into separate estimates. Only add features enabled on the billable pages.", [
        meter("Query fields", "1K query field pages",
          "Count pages processed with query fields and divide by 1,000. Use the separate query quote, regardless of field count."),
        meter("Premium analysis features", "1K add-on pages",
          "Use metered high-resolution, font or formula add-on pages in thousands. Keep query fields separate and check the billed combination.")
      ]),

    // https://learn.microsoft.com/en-us/azure/machine-learning/concept-plan-manage-cost
    "Machine Learning": guide("machine-learning",
      "Quote one training node-hour at its underlying VM rate. Include allocated idle hours. There is no additional Machine Learning fee for that VM. Check shared resources and network costs separately.", [
        meter("Online endpoint compute", "endpoint node-hour",
          "For managed online deployments, sum allocated replica-hours by ARM size, including idle time. Exclude unused upgrade quota, training and serverless calls. Count the VM only once."),
        meter("Training data and artifacts", "GB-month",
          "Use average stored GB by access tier and redundancy. Exclude any shared storage already priced and check operations separately.", "Blob Storage"),
        meter("Image registry", "day",
          "Count days for each separately billed registry once across workspaces. Check storage above the tier allowance.", "Container Registry"),
        meter("Secret operations", "10K operations",
          "Count separately billed vault requests by operation type in groups of 10,000. Check existing shared vault charges.", "Key Vault"),
        meter("Endpoint telemetry", "GB",
          "Use chargeable telemetry ingestion only. Exclude data already costed in a shared Log Analytics workspace.", "Application Insights")
      ]),

    "AI Speech": guide("speech",
      "For Standard real-time transcription, divide billed audio seconds by 3,600 and quote per audio hour. Batch, fast and custom transcription require their own rates. Add only separate real-time features and synthesis.", [
        meter("Speaker diarization", "diarization audio hour",
          "Sum real-time audio hours billed for distinguishing speaker turns. Exclude bundled diarization."),
        meter("Continuous language detection", "language ID audio hour",
          "Count real-time audio hours with continuous language identification enabled and confirm the per-feature charge."),
        meter("Prosody assessment", "prosody audio hour",
          "Use audio hours billed for the prosody feature of pronunciation assessment. Exclude base assessment unless billed separately."),
        meter("Neural speech synthesis", "million synthesized characters",
          "For a separate text-to-speech step, divide billed text characters by a million. Quote the voice class used.")
      ]),

    "AI Vision": guide("computer-vision",
      "Use a Group 1 operation such as Tag for the S1 rate per 1,000 transactions. Count each requested operation even in one Analyze call. Separate monthly bands and confirm OCR availability and pricing.", [
        meter("Captions and descriptions", "1K Group 2 transactions",
          "Use Group 2 transactions in thousands by volume band. Exclude these operations from the Group 1 total."),
        meter("Image embeddings", "1K image embedding transactions",
          "Count image embedding calls in thousands only when billed separately. Keep text embeddings on their own rate."),
        meter("Text embeddings", "1K text embedding transactions",
          "Count separately metered text embedding transactions in thousands. Do not substitute a language model token rate.")
      ]),

    // https://learn.microsoft.com/en-us/azure/ai-services/language-service/concepts/use-asynchronously
    "AI Language": guide("language",
      "Round each document up to 1,000-character records for each feature. Enter thousands of records. Use one monthly pricing group for Standard features billed together. A pooled total replaces those individual readings. Keep summaries, training and endpoints separate.", [
        meter("Key phrase extraction", "1K key phrase records",
          "Count records submitted for key phrases, including those in multi-feature calls. Divide by 1,000 and exclude already pooled records."),
        meter("Language detection", "1K language detection records",
          "Use records for the language detection feature in thousands. Check the shared monthly pricing band before entering the rate."),
        meter("Named entity recognition", "1K entity recognition records",
          "Use thousands of standard recognition records. Separate custom recognition and avoid reusing a bundled feature total."),
        meter("PII detection", "1K PII records",
          "Count standard text records processed for PII detection in thousands. Exclude page-based document redaction and any records already included in an aggregate."),
        meter("Summaries", "1K summarization records",
          "Combine each input and its output summary before rounding to text records. Sum the records and divide by 1,000.")
      ]),

    // https://learn.microsoft.com/en-us/azure/ai-services/translator/service-limits
    "AI Translator": guide("translator",
      "Quote S1 standard text per million characters. Count repeated translations and each target language. Keep document jobs out of text totals. Separate custom translation, training and model hosting.", [
        meter("Document translation", "million document characters",
          "Enter millions of billable characters for standard document jobs only. Check for separately charged image translation."),
        meter("Document image translation", "1K translated image units",
          "Round each translated image up in 500-character increments with at least one unit. Sum the units and divide by 1,000.")
      ]),

    "AI Content Safety": guide("content-safety",
      "For Standard web text analysis, round each input up to records of 1,000 Unicode code points and quote per 1,000 records. Exclude safeguards already bundled with a model deployment.", [
        meter("Prompt Shields", "1K prompt shield records",
          "Count separately metered prompt screening records in thousands. Exclude any already included in the text row."),
        meter("Groundedness detection", "1K groundedness records",
          "Use separately billed groundedness text records in thousands. Keep this check out of general text analysis totals."),
        meter("Protected material detection", "1K protected material records",
          "Enter thousands of records billed for protected material checks only. Check whether a model deployment includes them."),
        meter("Image analysis", "1K analyzed images",
          "Use billed images in thousands. Check the selected image or multimodal quote and exclude embedded safety filters.")
      ]),

    "AI Video Indexer": guide("video-indexer",
      "Use the Standard video preset rate per input minute for paid cloud indexing. Split presets and repeat runs. Audio has a separate rate even on the same file when both tracks are analyzed.", [
        meter("Audio indexing", "audio indexing input minute",
          "Use input minutes of files with audio analysis enabled. Match the audio preset and exclude any minutes already on a separate audio row."),
        meter("Video modification", "modification input minute",
          "Enter separately metered input minutes for encoding or face redaction. Check whether multiple actions share one modification job."),
        meter("Media storage", "GB-month",
          "Only for separately billed Blob Storage. Use stored media by tier and redundancy and check operations and network transfer.", "Blob Storage")
      ]),

    // https://learn.microsoft.com/en-us/azure/ai-services/content-understanding/pricing-explainer
    "AI Content Understanding": guide("content-understanding",
      "Count each page by its actual extraction class. Extraction alone needs no model tokens. For generative analysis add contextualization, then price the linked Foundry deployment once across this estimate and any OpenAI rows.", [
        meter("Context processing", "million context tokens",
          "For an applicable document analyzer use 1,000 context tokens per page. Quote one contextualization level per pass, per million tokens."),
        meter("Generative model input", "million model input tokens",
          "Use the linked model’s region, version and deployment type. Subtract cache hits once from total input and divide by one million. Exclude input already priced elsewhere."),
        meter("Cached model input", "million cached model input tokens",
          "Use measured cache reads only, divided by one million. Match the same deployment as uncached input. Exclude these reads from other input charges."),
        meter("Generative model output", "million model output tokens",
          "Use the linked deployment’s billed output tokens in millions. Exclude any output already on an OpenAI or other model row."),
        meter("Example embeddings", "million embedding tokens",
          "Use measured embedding tokens for labeled examples in millions. Confirm the embedding deployment quote and exclude repeated billing.")
      ]),

    "Bot Service": guide("bot-services",
      "Quote S1 premium channel traffic per 1,000 messages. Standard channel messages are included. Check separately provisioned app hosting, diagnostics and any AI calls.", [
        meter("Bot hosting", "instance-hour",
          "Include running App Service plan instances once across hosted apps. A channel registration alone does not provision a hosting plan.", "App Service"),
        meter("Bot telemetry", "GB",
          "Count separately billed Application Insights ingestion once. Check whether an existing workspace row already includes these logs.", "Application Insights"),
        meter("Voice input", "audio hour",
          "Use only separate Standard real-time speech transcription. Sum audio seconds and divide by 3,600.", "AI Speech")
      ]),

    "Integration Accounts": guide("logic-apps",
      "Use the Standard integration account hourly quote for provisioned time, once across all workflows. Agreements and maps are capacity limits. Check separate Logic Apps execution, connector and retention meters.", [
        meter("Consumption workflow actions", "action execution",
          "Only for linked Consumption workflows. Count separately billed built-in executions once. Use the Logic Apps guide for connector calls.", "Logic Apps")
      ]),

    "API Management": guide("api-management",
      "Group all Consumption operations by subscription. The retail schedule applies the first 100 packs once. For Basic v2 and Standard v2 add gateway hours and the separate request meter.", []),

    "Event Grid": guide("event-grid",
      "Count Basic publishes, delivery attempts and paid filters in 64 KB increments. Use gross millions with the retail schedule, which applies the first 0.1 million once. For Standard use namespace throughput units and separate MQTT and event meters.", []),

    "App Configuration": guide("app-configuration",
      "Daily store allowances are 3,000 requests for Developer, 200,000 for Standard and 800,000 for Premium, plus 800,000 with the included Premium replica. Check daily usage before summing excess.", [
        meter("Store request overage", "10K excess store requests",
          "Subtract the daily allowance for the chosen tier per store. Divide only the excess by 10,000. Exclude replica requests."),
        meter("Geographic replicas", "replica-day",
          "Count billed replica-days by region. Exclude the original store and the first included Premium replica."),
        meter("Replica request overage", "10K excess replica requests",
          "Deduct 200,000 per Standard replica-day or 800,000 per Premium replica-day. Divide excess requests by 10,000.")
      ]),

    "Static Web Apps": guide("app-service/static",
      "For Standard, divide active hours by 730 per app, including fractional hours. Check the app region. Share the 100 GB monthly bandwidth allowance across the subscription.", [
        meter("Bandwidth overage", "GB of total bandwidth",
          "Enter total GB before the allowance. Use one monthly pricing group per subscription and zero included units. For mixed regions, verify the split with a quote. Exclude any traffic already priced as overage or other egress."),
        meter("Enterprise-grade edge", "edge app-month",
          "Divide hours with managed edge enabled by 730 per app. Skip a separate Front Door charge for this feature."),
        meter("Consumption API executions", "million executions",
          "Count separately billed Consumption function runs in millions. Check shared allowances and price execution memory-time in Functions.", "Functions")
      ]),

    // https://learn.microsoft.com/en-us/azure/azure-signalr/signalr-concept-messages-and-connections
    "SignalR Service": guide("signalr-service",
      "Price Standard per unit-day. Divide actual provisioned unit-seconds by 86,400. Check peak connections for capacity and apply the included million messages per unit each day.", [
        meter("Outbound message overage", "million excess outbound messages",
          "Count outbound copies per recipient, rounding each up in 2 KB blocks. Sum daily excess after the allowance and divide by a million.")
      ]),

    // https://learn.microsoft.com/en-us/azure/azure-web-pubsub/concept-billing-model
    "Web PubSub": guide("web-pubsub",
      "Use the Standard daily unit quote, prorated by allocated seconds. Each unit-day covers one million equivalent messages. Recalculate the allowance per day when capacity changes.", [
        meter("Outbound traffic overage", "million excess equivalent messages",
          "Use outbound traffic in 2 KB equivalents, including broadcast copies. Exclude inbound traffic. Sum daily overage in millions.")
      ]),

    "Communication Services": guide("communication-services",
      "For IP calls sum connected minutes per billable Azure participant. Keep fractional minutes to millisecond precision. Exclude eligible Teams app users. The IP call rate includes data transfer. PSTN, carrier messaging, leased numbers and streaming require separate quotes.", [
        meter("Mixed recording", "mixed recording minute",
          "Use recorded duration once per mixed recording. Match audio-only or audio-video pricing and split recordings of different types."),
        meter("Unmixed audio recording", "recorded participant-minute",
          "Sum recorded minutes per participant for unmixed audio. Keep mixed recordings separate and count the same track once."),
        meter("Closed captions", "caption minute",
          "Use separately billed minutes of captions from the usage report. Check whether the call offer includes this feature."),
        meter("Chat messages", "chat message sent",
          "Count chargeable Azure chat messages sent. Exclude free Teams app activity, phone messages and email."),
        meter("Email sends", "email sent",
          "Count one send per recipient. Sending a message to 100 recipients means 100 sends. Add the transfer charge separately."),
        meter("Email transfer", "MB of email data",
          "Sum MB per recipient including headers, content and attachments. A 0.2 MB email sent to 100 recipients adds 20 MB. Count that transfer once.")
      ]),

    "Notification Hubs": guide("notification-hubs",
      "Count each Basic or Standard namespace once per month. Use a separate monthly push group for each subscription and tier. Check Free limits, tier changes and partial months separately.", [
        meter("Additional pushes", "million pushes",
          "Enter total pushes delivered to platform notification services in millions before the 10 million allowance. Standard changes price after 100 million. Remove duplicate net overage rows."),
        meter("Private Link add-on", "Private Link add-on month",
          "Count only billed months of the Notification Hubs feature. Confirm the scope on the quote and check separate endpoint charges."),
        meter("Availability zone add-on", "zone add-on month",
          "Verify whether zone redundancy was enabled by default and count billed add-on months. Check each namespace’s location.")
      ], "Count distinct paid namespaces. Several notification hubs can share a namespace and its base charge."),

    "Relay": guide("service-bus",
      "Divide billed listener-hours by 730 for listener-months. Verify partial hours from usage records. Apply the included 5 GB once across all eligible listeners. WCF Relay uses different meters.", [
        meter("Hybrid data overage", "GB of total hybrid transfer",
          "Use gross metered GB including connection and keep-alive traffic. Leave included units at zero. Use one monthly group and skip any duplicate net overage. Confirm shared cross-region allowances separately.")
      ]),

    "Fluid Relay": guide("fluid-relay",
      "Use the selected plan’s quote per million inbound operations. Include control traffic and round incoming payloads up in 2 KB blocks. Use the same plan for outbound operations, connected time and storage.", [
        meter("Operations out", "million outbound operations",
          "Count all copies delivered to clients, including the sender when echoed. Use measured outgoing operations divided by a million."),
        meter("Connected clients", "million client connectivity minutes",
          "Sum time for every connected client, including concurrent users. Divide total minutes by a million."),
        meter("Stored session data", "GB-month of session data",
          "Use prorated storage for Fluid session artifacts in GB-months. Exclude copies billed separately in other storage accounts.")
      ]),

    "IoT Hub": guide("iot-hub",
      "For Basic or Standard, levels 1, 2 and 3 allow 400,000, 6 million and 300 million messages per unit daily. Check 4 KB increments, throttling and tier features. Divide paid unit-days by 31.", [
        meter("Provisioning", "1K operations",
          "Include registrations and billable service API calls in thousands once across all hubs sharing a provisioning service.", "IoT Hub Device Provisioning Service"),
        meter("Device Update devices", "device-month",
          "Only for Standard Device Update. Count managed devices once and add the separate monthly instance fee in the Device Update guide.", "Device Update for IoT Hub")
      ]),

    "IoT Hub Device Provisioning Service": guide("iot-hub",
      "S1 has one price per 1,000 operations. Include repeat registrations, service changes, queries and applicable six-month enrollment keep-alives. Price the destination IoT Hub separately, once across provisioning services.", []),

    "IoT Operations": guide("iot-operations",
      "Use the Essentials license per node-hour after any eligible trial. Count nodes running workloads per instance. Check cluster infrastructure separately. Device Registry is billed even during the Operations trial.", [
        meter("Registered assets", "asset-hour",
          "Use asset hours including registered discoveries. Add registered device hours separately in Device Registry. Exclude assets already listed.", "Device Registry")
      ]),

    // The IoT Hub price sheet lists certificate meters under Azure Device Registry.
    // https://azure.microsoft.com/en-us/pricing/details/iot-hub/
    "Device Registry": guide("iot-operations",
      "Quote registered assets per hour, including registered discoveries. Keep devices separate. Check optional certificate management on the IoT Hub price sheet. Exclude the IoT Operations node license from this rate.", [
        meter("Registered devices", "registered device-hour",
          "Count registered devices and discovered devices by hours in the registry. Check lifecycle dates and exclude the asset inventory."),
        meter("Certificate authorities", "certificate authority-hour",
          "Only for optional registry certificate management. Sum billed hours for each authority and check existing IoT Hub cost rows."),
        meter("Certificate operations", "1K certificate operations",
          "Count billable certificate issuances and renewals in thousands. Use the registry operations quote, separate from provisioning.")
      ], "Count individual registered assets across registries. Review discovered assets and price devices separately."),

    "Maps": guide("azure-maps",
      "Use the Gen2 quote per 1,000 routing transactions. Count each batch route and round each matrix up in groups of four cells. Check the monthly allowance and volume band for each meter separately.", [
        meter("Base map tiles", "1K base map tile transactions",
          "Group base map tile requests in increments of 15. Enter the transaction count in thousands and exclude traffic and imagery layers."),
        meter("Traffic tiles", "1K traffic tile transactions",
          "Group traffic tile requests in increments of 15. Divide the billed transactions by 1,000. Keep traffic queries separate."),
        meter("Traffic queries", "1K traffic transactions",
          "Use non-tile traffic transactions in thousands. Exclude traffic already included in route calculations."),
        meter("Search", "1K search transactions",
          "Count batch queries individually and geocode autocomplete in groups of ten requests. Divide search transactions by 1,000.")
      ]),

    "IoT Central": guide("iot-central",
      "For existing apps use hourly peaks after two free devices per app. Use actual device-hours for hourly offers. Standard tiers 0, 1 and 2 earn 400, 5,000 and 30,000 messages per device-month including the free pair.", [
        meter("Message overage", "1K excess messages",
          "Round each message up in 4 KB units. Subtract the earned allocation per app once. Enter only excess messages in thousands.")
      ])
  };

  globalThis.ChargesApps = Object.freeze(charges);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.ChargesApps;
})();
