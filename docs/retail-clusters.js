// Consumption identifiers only. Require a fresh, primary match in the
// specified billing location and confirm deployment availability separately.
(() => {
  "use strict";
  const rules = [];

  // https://azure.microsoft.com/en-us/pricing/details/hdinsight/
  // https://learn.microsoft.com/en-us/azure/hdinsight/hdinsight-component-retirements-and-action-required
  // https://learn.microsoft.com/en-us/azure/hdinsight/hdinsight-selecting-vm-size
  // Use full node charges for the billed minutes, including idle time.
  // A shared size can have separate worker and head rows. Neither needs a
  // second VM charge. Skip retired Dv2 and ambiguous Edv5/Edsv5 meters.
  function node(series, sku, unit, apiSku = sku) {
    rules.push(Object.freeze({
      service:"HDInsight", sku, unit, apiService:"HDInsight",
      product:"HDInsight " + series + " Series", apiSku, meter:apiSku, apiUnit:"1 Hour"
    }));
  }
  for (const cores of [4, 8, 16, 20, 32, 48, 64, 96]) {
    for (const unit of ["node-hour", "head node-hour"]) {
      node("Eadsv5", "E" + cores + "ads v5", unit);
      const size = "E" + cores + "as v4";
      node("Eav4/Easv4", size, unit, "E" + cores + "a v4/" + size);
    }
  }
  // Fsv2 is for workers only. Count paid coordination nodes separately.
  // https://learn.microsoft.com/en-us/azure/hdinsight/hdinsight-supported-node-configuration
  for (const cores of [4, 8, 16, 32, 64, 72]) node("FSv2", "F" + cores + "s v2", "node-hour");
  node("Av2", "A4 v2", "ZooKeeper node-hour");

  // https://azure.microsoft.com/en-us/pricing/details/stream-analytics/
  // Aggregate the hourly peak SUs across one month per pricing group.
  // Dedicated V2 is billed for the cluster (minimum 12 SUs) even though
  // the API meter includes "Job". Never count the jobs on top of it.
  for (const [sku, unit] of [["Standard V2", "SU-hour"], ["Dedicated V2", "cluster SU-hour"]]) {
    rules.push(Object.freeze({
      service:"Stream Analytics", sku, unit, apiService:"Stream Analytics", product:"Stream Analytics",
      apiSku:sku, meter:sku + " Streaming Unit/Job", apiUnit:"1 Hour", thresholds:Object.freeze([730, 5840])
    }));
  }

  // https://learn.microsoft.com/en-us/azure/data-explorer/pricing-calculator
  // Global markup only. Sum production engine vCore-hours. Exclude
  // ingestion vCPUs and dev/test clusters. Price the VMs separately.
  rules.push(Object.freeze({
    service:"Data Explorer", sku:"Production engine markup", unit:"vCore-hour",
    apiService:"Azure Data Explorer", product:"Azure Data Explorer", apiSku:"Standard",
    meter:"Standard Engine Cluster Markup", apiUnit:"1 Hour", global:true
  }));

  globalThis.RetailClusters = Object.freeze(rules);
  if (typeof module !== "undefined" && module.exports) module.exports = globalThis.RetailClusters;
})();
