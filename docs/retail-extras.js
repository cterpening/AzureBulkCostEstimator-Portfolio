// Optional app, AI and IoT charges. Quantities and allowances must be confirmed.
(()=>{
  "use strict";

  function meter(label, unit, hint) {
    return Object.freeze({label, unit, hint});
  }

  const extras = {
    __proto__: null,

    // https://azure.microsoft.com/en-us/pricing/details/functions/
    "Functions": [
      meter("Always Ready baseline", "baseline GB-second",
        "Flex Consumption only. Multiply baseline memory in GB by provisioned seconds. Keep execution time and counts separate.")
    ],

    // https://azure.microsoft.com/en-us/pricing/details/logic-apps/
    "Logic Apps": [
      meter("Standard plan CPU", "vCPU-hour",
        "Count allocated cores times running hours across Standard instances. Count the shared plan once. Review its own storage account separately."),
      meter("Standard plan memory", "GiB-hour",
        "Multiply allocated GiB by running hours for each Standard instance. Check whether an existing plan row already covers this."),
      meter("Standard connector calls", "standard connector call",
        "Use billed calls to standard managed connectors, including retries. Exclude built-in operations and enterprise calls."),
      meter("Enterprise connector calls", "enterprise connector call",
        "Use billed calls to enterprise managed connectors. Check retries and split out standard calls and built-in operations."),
      meter("Data retention", "GB-month retained",
        "For Consumption only, enter average GB of separately billed retention. For Standard check the storage account instead.")
    ],

    // https://azure.microsoft.com/en-us/pricing/details/digital-twins/
    "Digital Twins": [
      meter("Messages", "1K messages",
        "Divide billed messages by 1,000, including applicable payload increments. Keep twin operations separate."),
      meter("Query units", "1K query units",
        "Sum metered query units and divide by 1,000. Individual queries can consume several units.")
    ],

    // https://azure.microsoft.com/en-us/pricing/details/iot-hub/
    "Device Update for IoT Hub": [
      meter("Device Update instance", "instance-month",
        "Count Standard Device Update instances once across all devices. Use billable months per instance.")
    ],

    // https://azure.microsoft.com/en-us/pricing/details/foundry-agent-service/
    "Foundry Agent Service": [
      meter("Hosted agent memory", "GiB-hour",
        "Multiply allocated GiB by running hours per managed session, including idle time before suspension. Sum across the same sessions as CPU. Price vCPU time, model tokens and tools separately.")
    ],

    // https://azure.microsoft.com/en-us/pricing/details/search/
    "AI Search": [
      meter("Semantic ranker", "1K semantic requests",
        "Divide semantic ranking requests by 1,000. Check monthly eligibility and apply any included requests only once.")
    ]
  };
  for (const list of Object.values(extras)) Object.freeze(list);
  globalThis.RetailExtras = Object.freeze(extras);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailExtras;
})();
