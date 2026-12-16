// Review records describe the coverage of entered charges. They never add
// amounts to the estimate. A linked row is still priced exactly once by ID.
(() => {
  "use strict";
  const parts = globalThis.PlanComponents || require("./plan-components.js");
  const {services} = globalThis.PlanServices || require("./plan-services.js");
  const model = globalThis.PlanModel || require("./plan-model.js");
  const idPattern = /^[a-zA-Z0-9_-]{1,64}$/;
  const validId = id => typeof id === "string" && idPattern.test(id);
  const validStamp = s => typeof s === "string" && /^[0-9a-f]{16}$/.test(s);
  // These alternative starting meters share their guide's related costs.
  // Other units can describe add-ons or plans that already include them.
  const serverless = Object.freeze({
    quantity:"Serverless accounts", usage:"Million RUs per account",
    hint:"Divide the monthly request units consumed by each account by 1,000,000. Enter 2.5 for 2,500,000 RUs.",
    combinedHint:"Add the monthly request units consumed across all accounts on this row and divide by 1,000,000 once.",
    caution:"Check the account count. Serverless replaces provisioned throughput. Check storage charges separately."
  });
  // https://azure.microsoft.com/en-us/pricing/details/service-bus/
  const hourlyRelay = Object.freeze({
    quantity:"Connected listeners", usage:"Hours per listener",
    hint:"Enter billed whole hours for each Hybrid Connections listener. Count running listener instances separately.",
    combinedHint:"Sum the billed whole hours across all Hybrid Connections listeners on this row for the month.",
    caution:"Use total transfer before the 5 GB shared allowance. Leave Included per row at zero. Verify partial hours from usage records and use the deployment region for both meters."
  });
  const hourlyDevices = Object.freeze({
    quantity:"Applications", usage:"Billable device-hours per app",
    hint:"For each hour count peak active devices beyond the first two free in the app. Sum the remaining device-hours for the month.",
    combinedHint:"Sum net device-hours after removing the first two active devices for each app each hour. Keep tiers separate.",
    caution:"Count all devices including the free pair for message allocation. Deduct the earned allowance per app before pricing excess messages."
  });
  // The same related charges apply when a retail meter measures a
  // different duration or deployment basis. Never convert usage silently.
  function alternate(unit, quantity, usage, hint, caution) {
    return Object.freeze({unit, quantity, usage, hint, caution});
  }
  const otherUnits = Object.freeze({
    __proto__:null,
    "Azure DevOps":alternate("user-day","Organizations","Paid Basic user-days per organization",
      "Sum active paid user-days after applying entitlements and the five free Basic users at the applicable billing scope.",
      "Do not enter the same user-days as monthly equivalents. Check Test Plans, paid jobs, credits, storage and security separately."),
    "Test Plans":alternate("user-day","Organizations","Paid Test Plans user-days per organization",
      "Sum user-days after trials and entitlements. Each day uses one thirty-first of the monthly price.",
      "Basic is included in the same organization. Check costs in other organizations separately."),
    "Azure Pipelines":alternate("job-day","Organizations","Paid parallel job-days per organization",
      "For the selected host type sum billable job-days after grants. Exclude separate GitHub-hosted agent minutes.",
      "Check self-hosted compute separately and avoid duplicate monthly commitments."),
    "Virtual Network Manager":alternate("subscription-hour","Managed subscriptions","Hours per subscription",
      "Use the subscription model only where it still applies. Count a subscription with deployed configurations once per hour.",
      "Choose one billing model for each manager. Review IP, verifier and peering charges separately."),
    "Stream Analytics":alternate("cluster SU-hour","Dedicated clusters","V2 SU-hours per cluster",
      "Sum peak provisioned streaming units in each billed hour, with at least 12 SUs per cluster.",
      "Dedicated capacity covers its jobs. Exclude these jobs from Standard V2. Group monthly tier usage separately."),
    "DDoS Protection":alternate("plan-hour","Network Protection plans","Hours enabled per plan",
      "Count each plan once in its billing region across linked virtual networks and subscriptions.",
      "Keep the included 100 IPs with the plan. For partial periods or a variable IP count use a verified overage quote."),
    "Firewall Manager":alternate("policy-hour","Firewall policies","Hours of analytics per policy",
      "Count enabled hours for each policy. A partial hour bills as a whole hour.",
      "Review shared policies, firewall deployment and third-party integrations separately."),
    "ExpressRoute Gateway":alternate("scale unit-hour","Scalable gateways","Scale unit-hours per gateway",
      "Sum billed scale units for each provisioned hour, including the minimum for your gateway.",
      "Avoid repeating fixed gateway charges. Price each circuit once."),
    "Azure Local":alternate("physical core-day","Physical cores","Billable days per core",
      "Count chargeable days for each physical core after the trial. Keep L1 and L2 systems separate.",
      "Check OEM and Hybrid Benefit coverage first. Review Windows guest rights and hardware separately."),
    "Integration Accounts":alternate("account-month","Integration accounts","Billable months per account",
      "Use one pricing month per 730 provisioned hours for each account. Use account-hour for actual hours. Count each shared account once.",
      "Review linked workflow charges and any customer-managed storage for Premium.")
  });
  // Alternative starting units with distinct checklists. Share unchanged
  // definitions so the same meter retains its name and instructions.
  const extra = (label,unit,hint) => Object.freeze({label,unit,hint});
  const unitGuides = Object.freeze({
    __proto__:null,
    // https://learn.microsoft.com/en-us/azure/virtual-desktop/azure-local-overview
    "Virtual Desktop":Object.freeze({
      unit:"active vCPU-hour on Azure Local", quantity:"Session hosts", usage:"Active vCPU-hours per host",
      hint:"Sum active virtual CPUs times running hours on Azure Local. Keep Azure VM hosts in separate pools and exclude their hours.",
      caution:"The AVD service fee covers only the virtual CPU component. Check access rights, physical host fees, activation and SMB profile storage separately.",
      extras:Object.freeze([
        Object.freeze({label:"Azure Local host fee",service:"Azure Local",unit:"physical core-month",
          hint:"Count physical cores once for the underlying Azure Local system. Link existing monthly or daily host charges, including hosts shared by several pools. Check trial and benefit coverage."}),
        ...parts["Virtual Desktop"].filter(m=>m.unit!=="disk-month")
      ])
    }),
    // https://azure.microsoft.com/en-us/pricing/details/container-instances/
    "Container Instances":Object.freeze({
      unit:"vCPU-hour", quantity:"Container groups", usage:"Billed vCPU-hours per group",
      hint:"Round up requested vCPUs per group to a whole number. Multiply by running seconds including image pull, then divide by 3,600. Price memory separately.",
      caution:"Round requested memory up to 0.1 GB per group. Add any Windows software charge separately.",
      extras:Object.freeze([
        extra("Hourly container memory","GB-hour","Round up requested GB per container group to the next tenth before multiplying by billed seconds. Divide by 3,600 for GB-hours. Use the CPU offer’s tier and region."),
        extra("Windows software","licensed vCPU-hour","Check the regional software surcharge for Standard Windows groups only. Use the same billed vCPU-hours as compute and exclude any bundled license."),
        ...parts["Container Instances"].filter(m=>m.service==="Log Analytics")
      ])
    }),
    // https://learn.microsoft.com/en-us/azure/logic-apps/logic-apps-pricing
    // https://azure.microsoft.com/en-us/pricing/details/storage/queues/
    "Logic Apps":Object.freeze({
      unit:"vCPU-hour", quantity:"Standard plans", usage:"Provisioned vCPU-hours per plan",
      hint:"For a Workflow Service Plan, sum allocated vCPUs times hours across instances, including idle time. Count a shared plan once and add its memory separately.",
      caution:"Standard includes built-in operations. Check connectors and storage separately. Exclude plans already billed under App Service Environment.",
      extras:Object.freeze([
        ...parts["Logic Apps"].filter(m=>["GiB-hour","standard connector call","enterprise connector call"].includes(m.unit)),
        extra("Workflow storage","GB-month of workflow storage","Enter separately billed GB-months per storage service, redundancy and tier. Check queue messages, tables, blobs and file shares. Link existing storage charges once. Quote other tiers, replication and transfer separately."),
        extra("Storage operations","10K storage operations","Divide billed operations by 10,000 for each storage service and class. Check queues, tables, blobs and file shares. Include retries, split additional I/O and link existing costs once. Workflow runs cannot determine storage requests."),
        Object.freeze({label:"Integration account",service:"Integration Accounts",unit:"account-hour",
          hint:"Only for a separately provisioned account. Count account hours once across linked workflows and check the account tier."})
      ])
    }),
    // https://learn.microsoft.com/en-us/azure/azure-netapp-files/azure-netapp-files-cost-model
    "NetApp Files":Object.freeze({
      unit:"GiB-hour", quantity:"Capacity pools", usage:"Provisioned GiB-hours per pool",
      hint:"Sum provisioned GiB for each hour. Remove separately billed cool capacity for the same hours.",
      caution:"Price cool storage separately. For Flexible pools check throughput above 128 MiB/s per pool. Review backup, restores and replication.",
      extras:Object.freeze([
        extra("Hourly cool capacity","GiB-hour of cool storage","Sum hourly cool GiB separately from hot capacity. Subtract that volume once from the provisioned pool and keep unused space at the hot rate."),
        ...parts["NetApp Files"].filter(m=>m.unit!=="GiB-month of cool storage")
      ])
    })
  });
  // Keep selections distinct for a paste containing both the starting
  // and alternative units, even where both lists contain a shared check.
  function variantKey(row) {
    const {service,unit}=row;
    // Premium includes requests. Keep its one scale-out check separate
    // from the two checks on Basic v2 and Standard v2 in either order.
    if (service==="API Management" && unit==="gateway unit-hour" &&
        ["Premium","Premium v2"].includes(gatewayTier(row))) return service+" · Premium";
    return unitGuides[service] && unitGuides[service].unit===unit ? service+" · "+unit : service;
  }
  // These guides have no companions for their consumption-only starting
  // units. Dedicated capacity has its own checks and separate usage meters.
  const capacityGuides = Object.freeze({
    __proto__:null,
    "API Management": Object.freeze({
      unit:"gateway unit-hour", quantity:"Services", usage:"Billed gateway unit-hours per service",
      hint:"Use first gateway unit hours for v2 and classic Premium. For classic Basic and Standard sum all provisioned unit-hours. Developer has one unit.",
      caution:"Keep Consumption separate. Check simultaneous unit counts per service and any workspace, self-hosted gateway or networking fees separately.",
      extras:Object.freeze([
        extra("Gateway requests","10K gateway operations","For Basic v2 and Standard v2 count operations across gateways, in packs of 10,000 before the service allowance. Premium v2 includes unlimited requests."),
        extra("Additional gateway units","additional gateway unit-hour","Sum unit-hours beyond the first per service. Check concurrent limits of 10 units for Basic v2 and Standard v2, 30 for Premium v2 and 12 per region for classic Premium.")
      ])
    }),
    "Event Grid": Object.freeze({
      unit:"throughput unit-hour", quantity:"Namespaces", usage:"Throughput unit-hours per namespace",
      hint:"Sum provisioned throughput units times hours by namespace. Do not use Basic operations for Standard traffic.",
      caution:"Use separate pricing groups for MQTT and event operations. Confirm the monthly billing scope before claiming either allowance.",
      extras:Object.freeze([
        extra("Standard event operations","million event operations","Count total event operations in millions before the Standard monthly grant. Round data up per 64 KB operation."),
        extra("Standard MQTT operations","million MQTT operations","Enter MQTT operations in millions after 64 KB increments. Do not include operations already billed under another protocol.")
      ])
    })
  });
  const allComponents = Object.freeze({__proto__:null,...parts,...Object.fromEntries(
    Object.entries({...capacityGuides,...unitGuides}).map(([service,alt])=>[
      service,Object.freeze([...new Set([...(parts[service]||[]),...alt.extras])])
    ]))});
  const alternateGuide = (service,matches) =>
    unitGuides[service] && matches(unitGuides[service].unit) ? unitGuides[service] :
    capacityGuides[service] && matches(capacityGuides[service].unit) ? capacityGuides[service] :
    otherUnits[service] && matches(otherUnits[service].unit) ? otherUnits[service] :
    service==="Cosmos DB" && matches("million RUs") ? serverless :
    service==="IoT Central" && matches("device-hour") ? hourlyDevices :
    service==="Relay" && matches("listener-hour") ? hourlyRelay : null;
  const alternative = ({service,unit}) => alternateGuide(service,name=>name===unit);

  // A source resource count can differ from the guide's billing quantity.
  // Check spelling variants here without changing the submitted unit or
  // weakening the exact match required for price and companion selection.
  function countCheck({service,unit}) {
    const checks=globalThis.PlanCountChecks;
    if (!unit || !Object.hasOwn(checks,service)) return "";
    const matches=name=>name.toLowerCase()===unit.toLowerCase();
    if (matches(services[service][0])) return checks[service];
    const guide=alternateGuide(service,matches);
    return guide ? "Check the number of "+guide.quantity.toLowerCase()+". "+guide.hint : "";
  }
  function gatewayTier(row) {
    if (row.service!=="API Management" || row.meterId || !row.sku) return;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    const offer=retail.pricingRule(row);
    return offer?.apiSku==="Secondary" ? "Premium" : offer?.apiSku;
  }
  function gatewayCompanion(row,unit) {
    const tier=gatewayTier(row);
    if (!tier || tier==="Consumption") return "";
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    const target=tier==="Premium" && unit==="additional gateway unit-hour" ? "Secondary" : tier;
    return retail.options(row.service).find(r=>r.apiSku===target && r.unit===unit)?.sku || "";
  }
  function choices(row) {
    if (row.service==="API Management" && row.unit==="gateway unit-hour" && gatewayTier(row)) {
      // Only Basic v2 and Standard v2 charge for gateway requests.
      // Classic Basic and Standard use the same price for every unit.
      return capacityGuides[row.service].extras.filter(m=>gatewayCompanion(row,m.unit));
    }

    // A Standard CPU draft generated alongside the original Logic Apps
    // checks already has its memory and connectors reviewed by that parent.
    if (row.service==="Logic Apps" && row.parentService===row.service && row.unit==="vCPU-hour") {
      return unitGuides["Logic Apps"].extras.filter(m=>!parts["Logic Apps"].includes(m));
    }
    // Entra already reviews the same balancer's bundle, data and IP.
    // Preserve any earlier explicit child decisions when reopening a plan.
    if (row.service==="Load Balancer" && row.parentService==="Entra Domain Services" && row.unit==="rule-hour") {
      return parts[row.service].filter(m=>m.service==="Bandwidth" || row.checks?.some(c=>c.label===m.label));
    }
    const alt=alternative(row);
    if (alt?.extras) return alt.extras;
    return Object.hasOwn(parts,row.service) && (services[row.service][0]===row.unit || alt) ? parts[row.service] : [];
  }

  // Paid user and workload counts can span several billing guides. Keep
  // people and app identities distinct even within one tenant.
  function license(row) {
    return row.unit==="user-month" && ["Power BI Pro","Entra ID"].includes(row.service) ||
      row.service==="Entra Workload ID" && row.unit==="identity-month";
  }
  function coveredLicense(row) {
    if (row.rate===0 && !row.bands || row.usage===0) return true;
    if (row.usage==null || row.quantity==null) return false;
    const count=row.usageBasis==="combined"?1:row.quantity;
    return Math.round(row.usage*1e6)*count<=Math.round(row.included*1e6);
  }
  // Compact change detector for a local review, not proof of authenticity.
  // A tenant's seat count can be a combined reading on one row. Bind
  // paid coverage to that reading and its terms, even if quantity is fixed.
  function stamp(row, label) {
    const fields=[row.id,label,row.service,row.unit,row.region,row.sku,row.meterId,row.quantity,row.scope];
    if (row.subscription || row.month) fields.push(model.billingKey(row));
    if (license(row)) fields.push(row.usage,row.usageBasis||"each",row.included,row.parentService,
      row.source,row.quoteRef,row.quoteUntil,row.checkedAt,row.matchedMeter,row.rate,row.bands);
    return fingerprint(JSON.stringify(fields));
  }
  function fingerprint(text) {
    let a = 2166136261, b = 5381;
    for (let i=0; i<text.length; i++) {
      a = Math.imul(a ^ text.charCodeAt(i), 16777619);
      b = Math.imul(b, 33) ^ text.charCodeAt(i);
    }
    return [a,b].map(v => (v>>>0).toString(16).padStart(8,"0")).join("");
  }

  // A split decision is one set of original row IDs. Keep each stamp
  // attached to its own ID, even when a worksheet reorders the links.
  function exactFields(value, fields) {
    return value && typeof value==="object" && !Array.isArray(value) &&
      Object.keys(value).length===fields.length && fields.every(k=>Object.hasOwn(value,k));
  }
  function splitList(links) {
    if (!Array.isArray(links) || links.length<2 || links.length>10000 || Object.keys(links).length!==links.length) {
      throw Error("Choose at least two distinct existing rows for a split charge.");
    }
  }
  function linkIds(item) {
    if (item.links) return item.links.map(entry=>typeof entry==="string"?entry:entry.link);
    return item.link ? [item.link] : [];
  }
  function validate(records, id) {
    if (!Array.isArray(records) || !records.length || records.length>32) throw Error("Invalid related decisions.");
    const labels = new Set();
    const checks = Array.from(records, record => {
      if (!record || typeof record !== "object" || Array.isArray(record) ||
          !validStamp(record.owner)) throw Error("Invalid related decision. Use Review charges.");
      const label = model.safeText(record.label, "Charge label", 100);
      if (labels.has(label)) throw Error("Repeated decision for " + label + ".");
      labels.add(label);
      const result = {label, owner:record.owner};
      if (record.links !== undefined) {
        splitList(record.links);
        const seen = new Set();
        result.links = Array.from(record.links, entry => {
          if (!exactFields(entry,["link","target"]) || !validId(entry.link) || entry.link===id ||
              seen.has(entry.link) || !validStamp(entry.target)) {
            throw Error("Invalid or repeated linked row for " + label + ".");
          }
          seen.add(entry.link);
          return {link:entry.link,target:entry.target};
        }).sort((a,b)=>a.link<b.link?-1:a.link>b.link?1:0);
      } else if (record.link !== undefined) {
        if (!validId(record.link) || record.link===id || !validStamp(record.target)) {
          throw Error("Invalid linked row for " + label + ".");
        }
        result.link = record.link;
        result.target = record.target;
      } else result.reason = model.safeText(record.reason,"Exclusion reason",160);
      if (!exactFields(record,Object.keys(result))) throw Error("Unexpected related decision field.");
      return result;
    });
    // The complete set of decisions occupies one editable Excel cell.
    if (JSON.stringify(checks).length>32767) {
      throw Error("Related decisions for row " + id + " exceed 32,767 characters. Link fewer rows or split the original charge.");
    }
    return checks;
  }

  // Only carry an exact tier to its unambiguous companion meters. In
  // particular, never copy a capacity SKU onto outbound bandwidth.
  const sameRegion = new Set(["Blob Storage","Azure Files","Container Instances","Container Apps","Functions","NetApp Files","Static Web Apps","Service Bus","Relay","Notification Hubs","Monitor","Application Insights","Log Analytics"]);
  const linkedGuides=new Set(["Container Registry","Elastic SAN","Table Storage","AI Language","Key Vault","Azure DevOps","PostgreSQL Flexible Server","Virtual WAN","VPN Gateway","Virtual Network Manager","Virtual Network Peering","Route Server","Traffic Manager","Defender for Cloud","Microsoft Sentinel",
    "Confidential Ledger","Automation","DNS Security Policy"]);
  function linkedOffer(row) {
    if (!linkedGuides.has(row.service) || row.meterId || !row.sku) return;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    return retail.options(row.service).find(r=>r.sku===row.sku && r.unit===row.unit);
  }
  const sameTier = new Set([...sameRegion,"SignalR Service","Front Door","Managed Grafana","Logic Apps"]);
  function tierLinked(row) {
    return sameTier.has(row.service) || capacityGuides[row.service]?.unit===row.unit;
  }
  function companionSku(row,unit) {
    if (row.service==="API Management") return gatewayCompanion(row,unit);
    if (row.meterId || !row.sku) return "";
    const parent=linkedOffer(row);
    if (parent) {
      if (row.service==="Key Vault" && unit.includes("key version-month") && parent.apiSku!=="Premium") return "";
      if (row.service==="Container Registry" && unit==="replica-day" && row.sku!=="Premium") return "";
      if (row.service==="AI Language" && parent.pooled && unit!=="1K summarization records") return "";
      // The compute size does not establish disk type or backup redundancy.
      if (row.service==="PostgreSQL Flexible Server") return "";
      if (row.service==="VPN Gateway" && ["S2S tunnel-hour","P2S connection-hour"].includes(unit)) return row.sku;
      if (row.service==="Route Server" && unit==="NVA route map connection-hour" && row.sku!=="Deployment with route maps") return "";
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      const offers=retail.options(row.service).filter(r=>r.unit===unit);
      // Never infer a firewall tier or whether an endpoint is external.
      if (row.service==="Elastic SAN" || row.service==="Key Vault") {
        const same=offers.filter(r=>r.apiSku===parent.apiSku);
        return same.length===1?same[0].sku:"";
      }
      if (offers.length===1) return offers[0].sku;
      return offers.find(r=>r.sku===row.sku)?.sku || "";
    }
    // These selected starting SKUs have one named storage companion,
    // even when the storage meter uses a different API SKU.
    if (row.service==="DDoS Protection" && row.sku==="Network Protection (730 h)" &&
        row.unit==="plan-month" && unit==="protected IP-month") return "All protected IPs (730 h)";
    if (row.service==="DocumentDB" && row.unit==="node-hour" && unit==="GiB-month of data") {
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      if (retail.options(row.service).some(r=>r.sku===row.sku && r.unit===row.unit)) return "General Purpose Storage";
    }
    if (row.service==="Managed Instance for Apache Cassandra" && row.unit==="node-hour" &&
        unit==="GB-month of backup") {
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      if (retail.options(row.service).some(r=>r.sku===row.sku && r.unit===row.unit)) return "Backup beyond two included copies";
    }
    if (row.service==="DNS" && row.sku==="Public zones (full month)" &&
        row.unit==="zone-month" && unit==="million queries") return "Public queries";
    if (row.service==="Cosmos DB" && row.unit==="100 RU/s-hour" && unit==="GB-month of data") {
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      if (retail.options(row.service).some(r=>r.sku===row.sku && r.unit===row.unit && r.regionalPair)) {
        return "Transactional storage";
      }
    }
    if (tierLinked(row)) {
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      const offers=retail.options(row.service);
      const parent=offers.find(r=>r.sku===row.sku && r.unit===row.unit);
      if (parent && row.service==="Notification Hubs" &&
          ["Private Link add-on month","zone add-on month"].includes(unit)) {
        return offers.find(r=>r.unit===unit)?.sku || "";
      }
      // Standard cool access has a separate API SKU. Do not infer its
      // eligibility for other service levels or encryption modes.
      const cool=row.service==="NetApp Files" && parent?.apiSku==="Standard" &&
        ["GiB-hour of cool storage","GiB-month of cool storage","GiB moved between tiers"].includes(unit);
      // Active and idle container replicas share an API SKU but consume
      // different CPU and memory meters. Keep the same state for both.
      const targets=parent && offers.filter(r=>r.apiSku===(cool?"Standard Storage with Cool Access":parent.apiSku) &&
        r.unit===unit && (row.service!=="Container Apps" || r.meter===parent.meter.replace("vCPU","Memory")));
      return targets?.length===1 ? targets[0].sku : "";
    }
    if (row.service!=="OpenAI") return "";
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    return retail.options("OpenAI").some(r=>r.sku===row.sku && r.unit===row.unit) ? row.sku : "";
  }

  function domainBalancer(row,service,unit) {
    if (row.service!=="Entra Domain Services" || service!=="Load Balancer") return "";
    if (unit==="rule bundle-hour") return "Standard first 5 rules";
    if (unit==="rule-hour") return "Standard additional rules only";
    if (unit==="GB processed") return "Standard";
    return "";
  }
  function reviewerLicense(row,service,unit) {
    return row.service==="Entra Workload ID" && service==="Entra ID" && unit==="user-month";
  }
  // A cross-service offer or a Standard hosting plan needs its own
  // location. Global Consumption usage says nothing about the host.
  function companionDefaults(row,meter) {
    return {...model.billingFields(row),...companionOffer(row,meter)};
  }
  function companionOffer(row,meter) {
    if (isBase(meter.label)) {
      const sku=meter.label===protectionBase?"Network Protection (730 h)":meter.label===busBase?"Standard":meter.label===relayBase?"Hybrid Connections":companionSku(row,meter.unit);
      return {region:row.region,sku};
    }
    // Snapshot copies are billed at the source. Leave the route blank
    // until the user verifies the destination's continent.
    if (row.service==="Disk Snapshots" && meter.service==="Bandwidth" && meter.unit==="GB inter-region outbound") {
      return {region:row.region,sku:""};
    }
    const balancer=domainBalancer(row,meter.service,meter.unit);
    if (balancer) return {region:"Global",sku:balancer};
    if (reviewerLicense(row,meter.service,meter.unit)) return {region:"",sku:"P2"};
    if (row.service==="Communication Services" && row.unit==="user-minute") {
      const globalUnit=["mixed recording minute","recorded participant-minute","caption minute"].includes(meter.unit);
      const sku={"recorded participant-minute":"Unmixed audio","caption minute":"Closed captions",
        "chat message sent":"Basic chat messages","email sent":"Email sends","MB of email data":"Email transfer"}[meter.unit]||"";
      return {region:globalUnit?"Global":row.region,sku};
    }
    if (!meter.service && linkedOffer(row)) {
      const sku=companionSku(row,meter.unit);
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      const offers=retail.options(row.service).filter(r=>r.unit===meter.unit);
      const global=offers.length && offers.every(r=>r.global===true);
      const regional=offers.length && offers.every(r=>!r.global);
      const share=row.service==="AI Language" && row.scope && sku && offers.some(r=>r.sku===sku && r.sharedVolume);
      return {sku,region:global?"Global":regional && row.region==="Global"?"":row.region,...(share?{scope:row.scope}:{})};
    }
    if (meter.service) {
      return {region:"",sku:""};
    }
    if (row.service==="Relay" && row.region==="Global" && meter.unit==="GB of total hybrid transfer") {
      return {region:"",sku:""};
    }
    const separateHost=row.service==="Logic Apps" && row.region==="Global" &&
      ["vCPU-hour","GiB-hour"].includes(meter.unit);
    return {region:separateHost?"":row.region,sku:companionSku(row,meter.unit)};
  }

  // A Content Understanding analyzer can reference an existing Foundry
  // charge instead of adding the same model tokens to the estimate twice.
  // Require both a supported deployment and the exact token role.
  function linkedModelRole(item,row) {
    if (row.meterId || item.row.meterId || item.row.service!==item.service ||
        !row.region || row.region!==item.row.region) return false;
    if (item.row.service==="OpenAI" && (item.row.sku!==row.sku ||
        item.row.unit!=="million uncached input tokens")) return false;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    const charge=retail.pricingRule(row);
    const alias={service:item.service,sku:row.sku,unit:item.unit,region:row.region};
    const target=retail.pricingRule(alias);
    if (charge?.apiService!=="Foundry Models" || !target ||
        ["apiService","product","apiSku","meter","apiUnit"].some(k=>charge[k]!==target[k])) return false;
    // A price may exist outside the documented model deployment regions.
    try { retail.request(alias); retail.request(row); } catch { return false; }
    return true;
  }
  // Modern Sentinel and workspace guides use the same interactive retention
  // meter. Never reuse long-term archive, compressed lake or ingestion rows.
  const workspaceGuides=new Set(["Log Analytics","Monitor","Application Insights"]);
  function retentionUnit(service) {
    if (service==="Microsoft Sentinel") return "GB-month analytics retention";
    if (workspaceGuides.has(service)) return "GB-month of interactive retention";
  }
  function matches(item, row) {
    if (!row || item.retired || item.allowance || item.overlap || item.row.id===row.id) return false;
    if (model.billingKey(item.row)!==model.billingKey(row)) return false;
    if (item.row.service==="Microsoft Sentinel" && row.service===item.row.service) {
      if (row.region!==item.row.region) return false;
      // The Graph hourly meter cannot stand in for notebook/Spark hours.
      // Preserve custom quotes but reject known SKUs in the wrong role.
      if (row.sku==="Graph" && item.unit==="compute-hour") return false;
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      if (retail.options(row.service).some(r=>r.sku===row.sku && r.unit!==item.unit)) return false;
    }
    if (item.row.service!==row.service && item.row.service===item.service &&
        (item.row.service==="Microsoft Sentinel" || row.service==="Microsoft Sentinel") &&
        item.unit===retentionUnit(item.service) && row.unit===retentionUnit(row.service)) {
      if (!row.region || row.region!==item.row.region || row.meterId || item.row.meterId) return false;
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      return retail.pricingRule(row)?.meter==="Analytics Logs Data Retention";
    }
    if ((item.row.service==="AI Content Understanding" && row.service==="OpenAI") ||
        (item.row.service==="OpenAI" && row.service==="AI Content Understanding")) {
      return linkedModelRole(item,row);
    }
    // Legacy recovery plans stored operations and egress under their
    // parent service. Preserve those exact quotes and support split links
    // to separately entered cache reads and writes without duplicating them.
    if (item.row.service==="Blob Storage" && item.service==="Blob Storage" && row.service===item.service &&
        row.unit==="10K replication operations" && ["10K read operations","10K write operations"].includes(item.unit)) {
      const operation=item.unit.split(" ")[1];
      return !row.meterId && !item.row.meterId && row.region===item.row.region &&
        /^GPv2 (Hot|Cool) (LRS|ZRS)$/.test(item.row.sku) && row.sku===item.row.sku+" "+operation;
    }
    const replication=["Site Recovery","Azure Migrate"].includes(item.row.service);
    if (replication && item.unit==="10K replication operations") {
      if (row.service===item.row.service && row.unit===item.unit) return true;
      if (row.service==="Blob Storage" && ["10K read operations","10K write operations"].includes(row.unit)) {
        return !row.meterId && /^GPv2 (Hot|Cool) (LRS|ZRS)$/.test(row.sku);
      }
    }
    if (item.row.service==="Disk Snapshots") {
      if (row.region!==item.row.region) return false;
      if (row.source!=="missing" && (!row.region || row.region==="Global")) return false;
      if (item.service==="Bandwidth" && item.unit==="GB inter-region outbound") {
        if (row.service!==item.service || row.meterId || row.included || /\bInternet\b/i.test(row.sku)) return false;
        const route="Different region within the same continent";
        // Earlier sheets used generic GB. A priced Internet route or an
        // unidentified quote on that unit must reopen the old decision.
        if (row.unit==="GB") return !!(row.sku===route && row.source==="manual" &&
          row.quoteRef && !row.scope && !row.bands);
        if (row.source==="lookup" && row.sku!==route) return false;
      }
    }
    if (item.row.service==="Site Recovery" && item.unit==="GB inter-region outbound" &&
        row.service===item.row.service && row.unit===item.unit) return true;
    if (item.row.service==="Bandwidth" && item.unit==="GB inter-region outbound" &&
        item.row.region && row.region && item.row.region!==row.region) return false;
    const balancer=domainBalancer(item.row,item.service,item.unit);
    if (balancer) {
      // Keep saved quotes using the original local units and links.
      // New lookups must select the Standard regional balancer, never
      // the distinct cross-region SKU that also bills in Global.
      if (row.service===item.row.service && row.source!=="lookup" &&
          (!row.region || row.region===item.row.region || row.region==="Global")) {
        return item.unit==="rule bundle-hour" && row.unit===item.unit ||
          item.unit==="GB processed" && row.unit==="GB load balanced";
      }
      if (row.service!==item.service || row.unit!==item.unit) return false;
      if (row.source==="manual" && row.region===item.row.region &&
          !/^(Global|Gateway)\b/i.test(row.sku)) return true;
      return row.sku===balancer && row.region==="Global";
    }
    // Previously the disk review linked to Managed Disks. Keep explicit
    // same-region links usable and avoid creating a second disk charge.
    const cassandra=item.row.service==="Managed Instance for Apache Cassandra";
    const linkedDisk=cassandra && item.unit==="disk-month" && row.service==="Managed Disks";
    // A Standard plan may already have separate rows for its storage
    // account. Link an explicit selection of the same charge type. Never
    // count retrieved data, bandwidth or unrelated capacity as operations.
    if (item.row.service==="Logic Apps" && item.row.unit==="vCPU-hour" &&
        item.service==="Logic Apps" && row.service!=="Logic Apps") {
      if (item.unit==="GB-month of workflow storage") {
        return row.unit==="GB-month" && ["Queue Storage","Blob Storage","Table Storage"].includes(row.service) ||
          row.service==="Azure Files" && row.unit==="GiB-month";
      }
      if (item.unit==="10K storage operations") {
        return row.service==="Blob Storage" && ["10K read operations","10K write operations"].includes(row.unit) ||
          row.service==="Queue Storage" && ["10K operations","10K Class 2 operations"].includes(row.unit) ||
          row.service==="Table Storage" && row.unit==="10K transactions";
      }
    }
    if (item.row.service==="Virtual Desktop" && item.row.unit==="active vCPU-hour on Azure Local" &&
        item.service==="Azure Local" && item.unit==="physical core-month") {
      return row.service==="Azure Local" && (row.unit==="physical core-month" || row.unit==="physical core-day");
    }
    if (item.service!==row.service && !linkedDisk) return false;
    if (cassandra && (linkedDisk || row.service===item.row.service) && row.region!==item.row.region) return false;
    if (item.row.service==="DDoS Protection" && row.region!==item.row.region) return false;
    if (item.row.service==="API Management" && gatewayTier(item.row)) {
      const required=gatewayCompanion(item.row,item.unit);
      if (row.region!==item.row.region || !required) return false;
      const retail=globalThis.PlanRetail || require("./plan-retail.js");
      const target=!row.meterId && retail.pricingRule(row);
      if ((target?.sku||row.sku)!==required && (target || row.source==="lookup")) return false;
    }
    const base=baseFor(item.row);
    if (base===peerBase && item.unit==="GB") {
      return row.unit==="GB" && row.sku==="Regional peering outbound" && row.region===item.row.region;
    }
    if (base===firewallBase && item.unit==="secured hub firewall-hour") {
      return row.unit===item.unit && row.sku===item.row.sku && row.region===item.row.region;
    }
    if (base===protectionBase && item.unit==="plan-month") {
      return row.unit===item.unit && row.region===item.row.region && row.sku==="Network Protection (730 h)";
    }
    if (base===notificationBase && item.unit==="namespace-month") {
      return row.unit===item.unit && row.sku===companionSku(item.row,item.unit) && row.region===item.row.region;
    }
    if (base===busBase && item.unit==="subscription-hour") {
      return row.unit===item.unit && row.sku==="Standard" && row.region===item.row.region;
    }
    if (base===relayBase && item.unit==="listener-month") {
      return row.region===item.row.region && ((row.sku==="Hybrid Connections" && row.unit===item.unit) ||
        (row.sku==="Hybrid Connections (whole hours)" && row.unit==="listener-hour"));
    }
    // The hourly and 730-hour plans have different prices and readings,
    // but either can document coverage for the corresponding workload.
    const hourlyDefender=item.row.service==="Defender for Cloud" && row.service===item.row.service &&
      ["storage account-month","protected vault-month"].includes(item.unit) && row.unit===item.unit.replace("-month","-hour");
    // Preserve previously quoted PostgreSQL GiB readings verbatim. The
    // named LRS lookup can only attach to a new native GB reading.
    const legacyBackup=item.row.service==="PostgreSQL Flexible Server" && item.unit==="GB-month of backup" &&
      row.unit==="GiB-month of backup" && row.source!=="lookup";
    const daily=item.row.service==="Azure DevOps" && ((item.unit==="user-month" && row.unit==="user-day") ||
      (item.unit==="job-month" && row.unit==="job-day"));
    if (item.unit!==row.unit && !hourlyDefender && !legacyBackup && !daily) return false;
    if (item.row.service===row.service && linkedOffer(item.row)) {
      if (["Virtual WAN","VPN Gateway","Elastic SAN","Table Storage","Key Vault","PostgreSQL Flexible Server",
          "Confidential Ledger","DNS Security Policy"].includes(row.service) && row.region!==item.row.region) return false;
      const current=linkedOffer(row), parent=linkedOffer(item.row);
      if (row.service==="AI Language" && current?.sharedVolume && parent.pooled) return false;
      if (row.service==="Table Storage" && current && current.apiSku!==parent.apiSku) return false;
      if (row.service==="Key Vault" && current && current.apiSku!==parent.apiSku) return false;
      if (row.service==="Container Registry" && current && row.unit==="replica-day" && parent.sku!=="Premium") return false;
      const expected=companionSku(item.row,row.unit);
      if (expected && row.sku!==expected && (linkedOffer(row) || row.service==="VPN Gateway" && /^VpnGw/.test(row.sku))) return false;
    }
    if (item.service==="DNS" && item.row.service==="DNS" && item.row.unit==="zone-month" &&
        (item.row.sku==="Private zones (full month)" && row.sku==="Public queries" ||
         item.row.sku==="Public zones (full month)" && row.sku==="Private queries")) return false;
    if (item.service==="Container Instances" && row.sku==="Standard Windows software" &&
        (item.row.region!==row.region || ["Standard Spot","Confidential containers ACI"].includes(item.row.sku))) return false;
    // An unpriced draft can still be linked. For a confirmed entitlement
    // record the reason instead of claiming a linked row buys more seats.
    if (license(row) && coveredLicense(row)) return false;
    if (reviewerLicense(item.row,item.service,item.unit)) return /^(?:(?:Microsoft )?Entra ID )?P2$/i.test(row.sku);
    if (["DocumentDB","Cosmos DB"].includes(item.row.service) && item.row.service===row.service &&
        item.row.region!==row.region) return false;
    if (tierLinked(item.row) && item.row.service===row.service) {
      const expected=companionSku(item.row,item.unit);
      if (expected && !(item.row.service==="Relay" && item.row.region==="Global") &&
          (sameRegion.has(item.row.service) || item.unit==="GiB-hour" && item.row.service==="Logic Apps")
          && row.region!==item.row.region) return false;
      if (expected && row.sku && row.sku!==expected) {
        const retail=globalThis.PlanRetail || require("./plan-retail.js");
        if (retail.options(row.service).some(r=>r.unit===row.unit && r.sku===row.sku)) return false;
      }
    }
    if (item.row.service!=="OpenAI" || row.service!=="OpenAI") return true;
    const input=companionSku(item.row), related=companionSku(row);
    return !input && !related || !!input && input===related && item.row.region===row.region;
  }

  function decisionFields(record) {
    if (record.links) return {links:linkIds(record)};
    if (record.link) return {link:record.link};
    return {reason:record.reason};
  }
  function inspectTargets(item,check,byId) {
    let name;
    for (const {link,target} of check.links || [check]) {
      const row=byId.get(link);
      if (!row) {
        item.detail="Linked row " + link + " is missing. Choose a replacement.";
        return;
      }
      if (!matches(item,row) || target!==stamp(row,item.label)) {
        item.detail=license(row) ? "Review the license count and terms for row "+link+". For covered seats, exclude this charge with a reason." :
          "The meter or quantity for linked row " + link + " changed. Check the coverage again.";
        return;
      }
      name=row.name;
    }
    item.state="linked";
    item.detail=check.links ? check.links.length+" linked rows" : name;
  }
  function linkedGroups(items,include) {
    const groups=new Map();
    function component(id) {
      if (!groups.has(id)) groups.set(id,{ids:new Set([id]),items:[]});
      return groups.get(id);
    }
    for (const item of items) {
      if (item.state!=="linked" || !include(item)) continue;
      let group=component(item.row.id);
      for (const target of linkIds(item)) {
        let other=component(target);
        if (other===group) continue;
        if (other.ids.size>group.ids.size) [other,group]=[group,other];
        for (const id of other.ids) {
          group.ids.add(id);
          groups.set(id,group);
        }
        group.items.push(...other.items);
      }
      group.items.push(item);
    }
    return new Set(groups.values());
  }
  // Compare a linked deployment once, even when the first unit is
  // split across rows or several additional units share its hours.
  // An aggregate can disprove compliance with the concurrent limit.
  // The hour-by-hour distribution must still be checked separately.
  function reconcileGateways(result,byId) {
    const groups=linkedGroups(result.items,item=>item.row.service==="API Management" &&
      [item.row.unit,item.unit].includes("additional gateway unit-hour") && gatewayTier(item.row));
    for (const {ids,items} of groups) {
      const tiers=new Set(items.map(item=>gatewayTier(item.row)));
      const limit={"Basic v2":10,"Standard v2":10,"Premium v2":30,Premium:12}[gatewayTier(items[0].row)];
      if (!limit) continue;
      let balance=0n;
      for (const id of ids) {
        const row=byId.get(id);
        if (row.usage==null || row.quantity==null) { balance=null; break; }
        const units=BigInt(Math.round(row.usage*1e6))*BigInt(row.usageBasis==="combined"?1:row.quantity);
        balance+=row.unit==="gateway unit-hour" ? units*BigInt(limit-1) : -units;
      }
      if (tiers.size===1 && (balance===null || balance>=0n)) continue;
      for (const item of items) {
        item.state="open";
        item.detail=tiers.size>1 ? "Use separate deployment hours for different API Management tiers." :
          "Additional gateway unit-hours exceed the "+limit+"-unit limit for the linked first-unit hours. Review the service, region and scale history.";
        result.linked--;
        result.open++;
      }
    }
  }
  // An aggregate receiving line can cover several senders, and a sender
  // can split its traffic. Compare each connected set once, counting every
  // row by ID so a shared link cannot silently double the one-way volume.
  function reconcilePeers(result,byId) {
    const groups=linkedGroups(result.items,item=>item.row.service==="Virtual Network Peering" && linkedOffer(item.row));
    for (const {ids,items} of groups) {
      let balance=0n;
      for (const id of ids) {
        const row=byId.get(id);
        if (row.usage==null || row.quantity==null) { balance=null; break; }
        const units=BigInt(Math.round(row.usage*1e6))*BigInt(row.usageBasis==="combined"?1:row.quantity);
        balance+=row.unit==="GB"?units:-units;
      }
      if (!balance) continue;
      for (const item of items) {
        item.state="open";
        item.detail="The linked ingress and egress volumes differ. Check the one-way GB, quantities and usage basis.";
        result.linked--;
        result.open++;
      }
    }
  }
  // An imported usage meter may be the only row in the plan. A charge
  // linked from the normal base checklist already has an owner. Otherwise
  // review its fixed cost once per group, never once per usage line.
  const busBase="Standard subscription base", relayBase="Hybrid Connections listeners";
  const notificationBase="Notification Hubs namespace fee";
  const protectionBase="Network Protection plan fee";
  const peerBase="Source peering traffic", firewallBase="Secured hub firewall deployment";
  const gatewayBase="First gateway unit";
  const isBase=label=>label===gatewayBase || label===peerBase || label===firewallBase || label===protectionBase || label===busBase || label===relayBase || label===notificationBase;
  function baseFor(row) {
    if (row.service==="API Management" && ["10K gateway operations","additional gateway unit-hour"].includes(row.unit) && gatewayTier(row)) return gatewayBase;
    if (row.service==="Virtual Network Peering" && row.unit==="GB peering inbound" && row.sku==="Regional peering inbound") return peerBase;
    if (row.service==="Virtual WAN" && row.unit==="GB secured hub firewall processing" && linkedOffer(row)) return firewallBase;
    if (row.service==="DDoS Protection" && row.unit==="protected IP-month" && row.sku==="All protected IPs (730 h)") return protectionBase;
    if (row.service==="Notification Hubs" && row.unit==="million pushes" &&
        (row.sku==="Basic pushes" || row.sku==="Standard pushes")) return notificationBase;
    if (row.service==="Service Bus" &&
        ((row.sku==="Standard operations" && row.unit==="million operations") ||
         (row.sku==="Standard brokered connections" && row.unit==="connection-month"))) return busBase;
    if (row.service==="Relay" && row.sku==="Hybrid transfer" && row.unit==="GB of total hybrid transfer") return relayBase;
  }
  function baseChecks(rows,byId) {
    const groups=new Map(), owners=new Map(), covered=new Set();
    for (const row of rows) {
      const label=baseFor(row);
      if (!label) continue;
      // Scale-out is a sum of hours, with no shared allowance. Keep
      // every extra-hours row in the deployment check even if a group
      // name was carried over from a spreadsheet of request readings.
      const scale=label===gatewayBase && row.unit==="additional gateway unit-hour";
      const scope=scale?null:model.scopeKey(row);
      const key=JSON.stringify([label,row.sku,row.region,row.meterId,scope || null,scope?null:row.id]);
      if (!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(row.id);
    }
    if (!groups.size) return owners;
    for (const row of rows) {
      if (!row.checks || !["API Management","Service Bus","Relay","Notification Hubs","DDoS Protection","Virtual Network Peering"].includes(row.service)) continue;
      for (const meter of choices(row)) {
        const record=row.checks.find(check=>check?.label===meter.label);
        if (!record || record.owner!==stamp(row,meter.label)) continue;
        for (const {link,target} of record.links || [record]) {
          const detail=byId.get(link);
          if (detail && target===stamp(detail,meter.label) &&
              matches({row,service:row.service,unit:meter.unit},detail)) covered.add(link);
        }
      }
    }
    for (const ids of groups.values()) {
      if (ids.some(id=>covered.has(id))) continue;
      ids.sort();
      const first=byId.get(ids[0]), label=baseFor(first);
      const scope=first.scope ? "Group "+first.scope+" · "+ids.length.toLocaleString("en-US")+(ids.length===1?" row. ":" rows. ") : "";
      const hint=scope+(label===gatewayBase ?
        "Link the first gateway unit on this service tier in the same region. Check for an existing deployment before adding another." :
        label===peerBase ?
        "Link the outbound row for this same-region transfer. The two ends bill the same one-way volume. Check reverse traffic separately." :
        label===firewallBase ?
        "Processing requires a secured hub firewall. Link the deployment for this region and tier, or explain where it is covered." :
        label===protectionBase ?
        "The first 100 IPs are included with one Network Protection plan. Link the plan in its billing region or confirm where its fee is covered. Keep each IP in only one plan." :
        label===notificationBase ?
        "Check the base fee for every namespace using this tier. Link existing namespace-months or explain where they are billed. Check zone redundancy and Private Link separately." :
        label===busBase ?
        "Check the Standard base fee once per Azure subscription. Link the subscription hours or explain where the fee is covered. Check both operations and connections." :
        "Transfer excludes the listener fee. Link the billed listener-months or listener-hours, or confirm where the fee is covered.");
      const token=fingerprint(JSON.stringify(ids.map(id=>stamp(byId.get(id),label))));
      const unit=label===gatewayBase?"gateway unit-hour":label===peerBase?"GB":label===firewallBase?"secured hub firewall-hour":label===protectionBase?"plan-month":label===notificationBase?"namespace-month":label===busBase?"subscription-hour":"listener-month";
      owners.set(first.id,{label,unit,hint,token});
    }
    return owners;
  }
  const sourceScope="FOCUS charge coverage";
  function sourceCheck(row) {
    const ref=row.inventorySource;
    if (!ref || ref.view==="meter" || ![ref.charge,ref.unit,ref.service].includes("Multiple")) return;
    return {label:sourceScope,unit:row.unit,overlap:true,
      token:fingerprint(JSON.stringify([stamp(row,sourceScope),ref,row.usage,row.usageBasis])),
      hint:"This summary combines different historical charges. Check the resource and price ID view for missing meters. Include separate forecast rows where needed, then explain which charges this estimate covers."};
  }
  const accessOverlap="Potential duplicate external users";
  const licenseOverlap="Potential duplicate licenses";
  const domainOverlap="Potential duplicate load balancing";
  const dnsScope="DNS volume bands";
  const periodOverlap="Potential duplicate time";
  const firewallOverlap="Potential duplicate firewall";
  const languageOverlap="Shared language pricing";
  const meterOverlap="Potential duplicate meter";
  const separateGuides=new Set(["Logic Apps","Blob Storage","Queue Storage","Table Storage",
    "Azure Files","OpenAI","AI Content Understanding","Microsoft Sentinel",...workspaceGuides]);
  function sharedMeter(row) {
    if (row.meterId || !row.sku) return;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    // A Linux VM pasted alongside a managed online deployment can
    // represent the same capacity. Compare only exact eligible sizes.
    if (row.service==="Virtual Machines" && row.unit==="hour" ||
        row.service==="Machine Learning" && ["node-hour","endpoint node-hour"].includes(row.unit)) {
      const endpoint=retail.pricingRule({service:"Machine Learning",sku:row.sku,unit:"endpoint node-hour"});
      if (endpoint) return [row.region,endpoint.apiService,endpoint.product,endpoint.apiSku,endpoint.meter,endpoint.apiUnit];
    }
    if (!separateGuides.has(row.service)) return;
    const offer=retail.pricingRule(row);
    if (!offer || !["Storage","Foundry Models"].includes(offer.apiService) &&
        !(offer.apiService==="Log Analytics" && offer.meter==="Analytics Logs Data Retention")) return;
    return [row.region,offer.apiService,offer.product,offer.apiSku,offer.meter,offer.apiUnit];
  }
  const overlapLabels=new Set([accessOverlap,licenseOverlap,meterOverlap,languageOverlap,firewallOverlap,"Potential duplicate telemetry","Potential duplicate pushes",dnsScope,periodOverlap,domainOverlap]);
  // Both units can describe the same consumption. Keep distinct charges
  // (e.g. hot and cool capacity) in separate comparisons.
  const timeUnits=new Map([
    ["Azure DevOps",[["user-day","user-month"]]],
    ["Azure Pipelines",[["job-day","job-month"]]],
    ["Test Plans",[["user-day","user-month"]]],
    ["PostgreSQL Flexible Server",[["GB-month of backup","GiB-month of backup"]]],
    ["Defender for Cloud",[["storage account-hour","storage account-month"],["protected vault-hour","protected vault-month"]]],
    ["Virtual Network Manager",[["subscription-hour","network-hour"]]],
    ["Integration Accounts",[["account-hour","account-month"]]],
    ["Firewall Manager",[["policy-hour","policy-month"]]],
    ["DDoS Protection",[["plan-hour","plan-month"]]],
    ["Azure Local",[["physical core-day","physical core-month"]]],
    ["IoT Central",[["device-hour","device-month"]]],
    ["NetApp Files",[["GiB-hour","GiB-month"],["GiB-hour of cool storage","GiB-month of cool storage"]]],
    ["Update Manager",[["server-day","server-month"]]],
    ["Container Instances",[["vCPU-second","vCPU-hour"],["GB-second","GB-hour"],
      ["licensed vCPU-second","licensed vCPU-hour"]]]
  ]);
  function overlapChecks(rows) {
    const groups=new Map(), owners=new Map();
    // Simplified Analytics also covers ingestion that a user may have
    // supplied under a workspace guide's starting quote, before a lookup.
    const simplified=row=>row.service==="Microsoft Sentinel" && row.unit==="GB" &&
      !row.meterId && row.sku==="Analytics pay-as-you-go";
    const workspace=row=>JSON.stringify([model.billingKey(row),row.region]);
    const bundled=new Set();
    for (const row of rows) if (row.usage>0 && simplified(row)) bundled.add(workspace(row));
    for (const row of rows) {
      if (!(row.usage>0)) continue;
      let label, kind;
      const meter=sharedMeter(row);
      if (meter) {
        label=meterOverlap;
        kind=JSON.stringify([row.service,row.unit]);
      } else if (row.service==="Virtual Desktop" && row.unit==="external user-month") {
        // No user identifiers are required. Separate pools or regions may
        // serve the same users, including at different monthly price tiers.
        label=accessOverlap;
        kind=row.id;
      } else if (license(row) && !coveredLicense(row)) {
        label=licenseOverlap;
        kind=row.id;
      } else if (row.service==="AI Language" && linkedOffer(row)?.sharedVolume) {
        label=languageOverlap;
        kind=JSON.stringify([!!linkedOffer(row).pooled,row.scope?.toLowerCase()||row.id]);
      } else if (row.service==="Firewall" && ["deployment-hour","GB processed"].includes(row.unit) ||
          row.service==="Virtual WAN" && ["secured hub firewall-hour","GB secured hub firewall processing"].includes(row.unit)) {
        label=firewallOverlap;
        kind=row.service;
      } else if (model.meterService(row)==="Analytics Logs" || simplified(row) ||
          bundled.has(workspace(row)) && workspaceGuides.has(row.service) && row.unit==="GB" &&
          !row.meterId && row.sku===services[row.service][2]) {
        label="Potential duplicate telemetry";
        kind=row.service;
      } else if (row.service==="Notification Hubs" &&
          (row.unit==="million excess pushes" || row.unit==="million pushes")) {
        label="Potential duplicate pushes";
        kind=row.unit;
      } else if (row.service==="DNS" && ["zone-month","million queries"].includes(row.unit)) {
        label=dnsScope;
        kind=JSON.stringify([row.sku,row.region,row.scope?.toLowerCase()||row.id]);
      } else if (row.service==="Entra Domain Services" && ["rule bundle-hour","GB load balanced"].includes(row.unit) ||
          row.service==="Load Balancer" && ["rule bundle-hour","GB processed"].includes(row.unit) &&
          !/^(Global|Gateway)\b/i.test(row.sku)) {
        label=domainOverlap;
        kind=row.service;
      } else if (timeUnits.get(row.service)?.some(pair=>pair.includes(row.unit))) {
        label=periodOverlap;
        kind=row.unit;
      } else continue;
      const identity=meter ? JSON.stringify([label,...meter]) : label===accessOverlap ? label :
        label===licenseOverlap ? JSON.stringify([label,row.service]) : label===firewallOverlap ?
        JSON.stringify([label,row.region,row.unit.startsWith("GB")?"traffic":"deployment"]) :
        label===periodOverlap ?
        JSON.stringify([label,row.service,row.region,timeUnits.get(row.service).findIndex(pair=>pair.includes(row.unit))]) :
        label===domainOverlap ?
        JSON.stringify([label,row.unit.startsWith("GB")?"traffic":"bundle"]) :
        JSON.stringify([label,label===dnsScope?row.unit:row.region]);
      // User licenses can span subscriptions. A monthly charge cannot
      // overlap the same resource's charge in another month.
      const boundary=label===licenseOverlap || label===accessOverlap ? row.month||"" : model.billingKey(row);
      const key=JSON.stringify([identity,boundary]);
      if (!groups.has(key)) groups.set(key,{label,kinds:new Set(),members:[]});
      const group=groups.get(key);
      group.kinds.add(kind);
      group.members.push(row);
    }
    for (const {label,kinds,members} of groups.values()) {
      if (kinds.size<2) continue;
      members.sort((a,b)=>a.id<b.id?-1:1);
      const first=members[0];
      const token=fingerprint(JSON.stringify(members.map(row=>[stamp(row,label),row.usage,row.usageBasis])));
      const count=members.length.toLocaleString("en-US");
      if (label===licenseOverlap) {
        const guidance=first.service==="Power BI Pro" ?
          "Count each paid Pro user once across Fabric, Embedded and standalone plans. Check bundled licenses." :
          first.service==="Entra ID" ?
          "Check that P1 and P2 groups do not count the same people. Include only uncovered P2 reviewers and check existing entitlements." :
          "Count each eligible workload identity once across Premium features. Keep human reviewers on a separate Entra ID row.";
        owners.set(first.id,{label,unit:first.unit,overlap:true,token,licenseIds:members.map(r=>r.id),
          hint:"These "+count+" "+first.service+" rows may overlap. "+guidance+
            " Confirm separate tenants, distinct groups or different periods without naming individuals."});
        continue;
      }
      const hint=label===accessOverlap ?
        "These "+count+" rows may count the same users. Keep each connected user once per tenant and billing month across all pools, regions and subscriptions. Use the first subscription accessed. Any desktop use replaces apps-only access. Confirm the counts are distinct." :
        label===meterOverlap ?
        "These "+count+" rows use the same "+sharedMeter(first)[4]+" meter under different guides or units. Link an existing charge instead of adding a second copy. Confirm separate resources or disjoint usage periods." :
        label===languageOverlap ?
        "These "+count+" rows use one Standard text meter. Combine features billed together in a single monthly group. Check that a pooled count does not already include an individual feature." :
        label===firewallOverlap ?
        "These "+count+" rows include standalone Firewall and Virtual WAN secured hub charges in the same region. Check that the same firewall hours or processed GB are not billed twice." :
        label===periodOverlap ?
        "These "+count+" "+first.service+" rows use both "+[...kinds].sort().join(" and ")+
        ". Keep a single reading for the same resource and time span. Confirm separate resources or non-overlapping periods." :
        label===dnsScope ?
        "These "+count+" rows use separate DNS prices or groups. Check that they represent independent billing scopes. "+
        (first.unit==="zone-month"?"Repeating the first 25 zones can overstate the cost. Verify mixed public and private billing or use a quote.":
          "Query bands apply across the subscription. Combine the same public offer and use a quote for mixed rates.") :
        label===domainOverlap ?
        "These "+count+" rows include a previous Entra Domain Services charge and a separate Load Balancer charge. Keep the same bundle hours or processed GB only once. Confirm distinct balancers or periods." :
        label==="Potential duplicate telemetry" && kinds.has("Microsoft Sentinel") ?
        "Simplified Sentinel includes Log Analytics ingestion. These "+count+" rows could include the same records. Keep each GB once and confirm that separate workspace charges cover distinct usage." :
        label==="Potential duplicate telemetry" ?
        "These "+count+" rows use the same ingestion meter under "+[...kinds].sort().join(", ")+
        ". A workspace total can already include application telemetry. Keep only distinct GB. Sharing the allowance does not remove duplicate readings." :
        "These "+count+" rows use both gross pushes and manually priced excess. The gross schedule already includes the paid excess. Remove any duplicate volume.";
      owners.set(first.id,{label,unit:first.unit,overlap:true,token,hint});
    }
    return owners;
  }

  // A repeated grant has one review, regardless of how many rows draw on
  // it. Attach the decision to a stable ID and sign every member's scope,
  // meter, applicable tiers and dated evidence. A renewed quote or lookup
  // requires a fresh decision even if membership did not change.
  const grantLabel="Duplicate free allowance", deductionLabel="Repeated included units";
  const isGrant=label=>label===grantLabel || label===deductionLabel;
  function repeatedGrants(rows,byId,now) {
    const owners=new Map();
    if (!rows.some(r=>(r.source==='lookup' || r.source==='manual') && (r.included>0 || r.rate===0 && r.scope && r.bands))) return owners;
    const retail=globalThis.PlanRetail || require("./plan-retail.js");
    for (const allowance of retail.allowanceRisks(rows,now)) {
      const ids=allowance.rowIds.slice().sort();
      const token=fingerprint(JSON.stringify([allowance.key,allowance.units,ids.map(id=>{
        const row=byId.get(id);
        return [id,row.scope ? model.scopeKey(row) : row.month||row.subscription ? model.billingKey(row) : undefined,row.region,row.sku,row.meterId,row.matchedMeter,row.primaryRegion,
          row.source,row.bands,row.checkedAt,row.validUntil,row.quoteRef,row.quoteUntil,row.included,row.rate,
          ...(allowance.custom?[row.service,row.quantity,row.usage,row.usageBasis]:[])];
      })]));
      const perRow=allowance.individualIds?.length;
      const hint=allowance.custom ?
        "Different quoted meters each deduct "+allowance.units.toLocaleString("en-US",{maximumFractionDigits:6})+" "+allowance.unit+
        ". Check each agreement. If the same benefit covers multiple charges, correct the deductions in the inventory. Confirm only independently eligible allowances." :
        allowance.crossSubscription ?
        "This monthly grant may cover multiple subscriptions. Check the billing account or shared plan before counting another free tier. Assign the shared usage to one billing scope, or confirm independent entitlements." :
        allowance.assigned ? "These entries assign "+allowance.assigned+" "+allowance.unit+
        " to free usage. The monthly allowance for "+allowance.scopeLabel+" is "+
        allowance.units.toLocaleString("en-US",{maximumFractionDigits:6})+" "+allowance.unit+
        ". Keep each price separate. Check the split and correct included units or free tiers in the inventory. Confirm separate allowances only if each qualifies." :
        perRow ? perRow+" individual deductions and "+allowance.scopes.length+" pricing groups may share one allowance of "+
        allowance.units.toLocaleString("en-US",{maximumFractionDigits:6})+" "+allowance.unit+
        ". Pool compatible manual rows or correct overlapping deductions in the inventory. Confirm separate allowances only if each qualifies." :
        allowance.scopes.length+" pricing groups each start a free tier of "+
        allowance.units.toLocaleString("en-US",{maximumFractionDigits:6})+" "+allowance.unit+" for "+allowance.scopeLabel+
        ". Combine matching groups billed together or confirm separate entitlements. "+
        "If one allowance spans different meters or regions, use a verified quote.";
      owners.set(ids[0],{label:perRow?deductionLabel:grantLabel,service:allowance.service,unit:allowance.unit,hint,allowance,token});
    }
    return owners;
  }
  function mergeAllowance(rows,key,fromScope,toScope,now=Date.now()) {
    if (now===null) throw Error("A historical baseline cannot be merged.");
    const byId=new Map(rows.map(row=>[row.id,row]));
    if (byId.size!==rows.length) throw Error("Duplicate row IDs.");
    const entry=[...repeatedGrants(rows,byId,now)].find(([,v])=>v.allowance.key===key);
    if (!entry) throw Error("The allowance changed. Review the current groups.");
    const [owner,{allowance}]=entry;
    if (allowance.custom) throw Error("Different quoted meters need separate prices.");
    if (allowance.crossSubscription) throw Error("Do not combine different subscriptions.");
    if (allowance.individualIds) throw Error("Check the individual deductions before combining groups.");
    if (fromScope===toScope || !allowance.scopes.includes(fromScope) || !allowance.scopes.includes(toScope)) {
      throw Error("Choose two different current pricing groups.");
    }
    const from=model.scopeKey({...byId.get(owner),scope:fromScope});
    const to=model.scopeKey({...byId.get(owner),scope:toScope});
    const updated=rows.map(row=>{
      let next=row;
      if (row.id===owner && row.checks?.some(c=>c.label===grantLabel)) {
        next={...row,checks:row.checks.filter(c=>c.label!==grantLabel)};
        if (!next.checks.length) delete next.checks;
      }
      return model.scopeKey(row)===from?{...next,scope:toScope}:next;
    });
    // The normal group calculation checks units, route, region, source,
    // meter identity, every tier and the combined volume ceiling.
    const plan=model.calculate({name:"Combined allowance",budget:null,rows:updated});
    const group=plan.pricingGroups.find(g=>model.scopeKey(g)===to);
    if (!group || group.issue) throw Error(group?.issue || "Check these groups before combining.");
    return updated;
  }

  // Limit pooling to a single unambiguous manual quote. Never rewrite
  // retail evidence or add usage to an unrelated existing group.
  function poolIncluded(rows,token,name,now=Date.now()) {
    if (now===null) throw Error("A historical baseline cannot be pooled.");
    const byId=new Map(rows.map(r=>[r.id,r]));
    if (byId.size!==rows.length) throw Error("Duplicate row IDs.");
    const entry=[...repeatedGrants(rows,byId,now).values()].find(item=>item.token===token);
    const allowance=entry?.allowance;
    if (!allowance?.individualIds || allowance.scopes.length || allowance.custom || allowance.crossSubscription) {
      throw Error("Review the current deductions and any existing pricing groups separately.");
    }
    const scope=model.safeText(name,"Pricing group",64);
    const destination=model.scopeKey({...byId.get(allowance.individualIds[0]),scope});
    if (rows.some(r=>model.scopeKey(r)===destination)) {
      throw Error("Use a new pricing group name.");
    }
    const ids=new Set(allowance.individualIds);
    const updated=rows.map(row=>{
      if (!ids.has(row.id)) return row;
      if (row.source!=="manual") throw Error("Only matching manual quotes can be pooled. Review retail prices separately.");
      const bands=model.tierText(model.decimalText(row.included)+"="+model.decimalText(row.rate));
      const next={...row,scope,bands,included:0,rate:0};
      if (row.checks) {
        next.checks=row.checks.filter(c=>!isGrant(c.label));
        if (!next.checks.length) delete next.checks;
      }
      return next;
    });
    const plan=model.calculate({name:"Shared allowance",budget:null,rows:updated});
    const group=plan.pricingGroups.find(g=>model.scopeKey(g)===destination);
    if (!group || group.issue) throw Error(group?.issue || "Check the quoted prices and billing group.");
    return {rows:updated,group};
  }

  // One reviewed decision may cover thousands of groups and rows. For
  // reports mark every affected charge while counting the decision once.
  function grantReview(items) {
    const byId=new Map(), byScope=new Map();
    let pending=false;
    for (const {allowance,state} of items) {
      if (!allowance) continue;
      if (state==="open") pending=true;
      const status=state==="open"?"Check for duplicate allowance":"Separate allowances confirmed";
      for (const id of allowance.rowIds) byId.set(id,status);
      for (const key of allowance.scopeKeys || allowance.scopes.map(name=>name.toLowerCase())) byScope.set(key,status);
    }
    return {byId,byScope,pending};
  }

  function inspect(rows,now=Date.now()) {
    const byId = new Map(rows.map(r=>[r.id,r]));
    if (byId.size!==rows.length) throw Error("Duplicate row IDs.");
    const grants=repeatedGrants(rows,byId,now), bases=baseChecks(rows,byId), overlaps=overlapChecks(rows);
    const result = {items:[], open:0, linked:0, excluded:0, total:0};
    for (const row of rows) {
      const grant=grants.get(row.id);
      const base=bases.get(row.id);
      let list=choices(row);
      const coverage=sourceCheck(row);
      if (coverage) list=[coverage,...list];
      if (overlaps.has(row.id)) list=[overlaps.get(row.id),...list];
      if (base) list=[base,...list];
      if (grant) list=[grant,...list];
      const checks = row.checks===undefined ? [] : validate(row.checks,row.id);
      for (const meter of list) {
        const {label,unit,hint} = meter;
        const item = {row, label, unit, service:meter.service||row.service, hint,
          state:"open", detail:"Confirm whether this charge applies."};
        if (meter.overlap) {
          item.overlap=true;
          if (meter.licenseIds) item.licenseIds=meter.licenseIds;
          item.detail=label===sourceScope?"Check the charges combined in this summary.":label===dnsScope?"Verify independent DNS billing scopes.":"Remove duplicate usage or confirm distinct readings.";
        }
        if (meter.allowance) {
          item.allowance=meter.allowance;
          if (meter.allowance.individualIds) item.token=meter.token;
          item.detail=meter.allowance.individualIds?"Verify the included units on each row.":"Verify that each pricing group has its own allowance.";
        }
        const check = checks.find(c=>c.label===label);
        if (check) {
          Object.assign(item,decisionFields(check));
          if (check.owner!==(meter.token||stamp(row,label))) item.detail="The original quantity or billing details changed. Review again.";
          else if (meter.overlap && !check.reason) item.detail="Confirm distinct readings.";
          else if (meter.allowance && !check.reason) item.detail="Confirm the billing scopes again.";
          else if (check.reason) {
            item.state="excluded";
            item.detail=check.reason;
          } else inspectTargets(item,check,byId);
        }
        result.items.push(item);
        result[item.state]++;
      }
      // Never reuse a decision after switching to an unrelated guide.
      for (const record of checks) {
        // Group decisions are inactive once the allowance overlap is gone
        // or a linked base covers the group. Tokens bind them to their members.
        if (isGrant(record.label) || isBase(record.label) || overlapLabels.has(record.label) || list.some(c=>c.label===record.label)) continue;
        result.items.push({row,label:record.label,unit:"",service:"",retired:true,
          ...decisionFields(record),state:"open",hint:"Clear this old decision. Review any existing charge separately.",
          detail:"This charge is no longer in the selected guide."});
        result.open++;
      }
    }
    reconcilePeers(result,byId);
    reconcileGateways(result,byId);
    result.total=result.items.length;
    return result;
  }

  // Build new records on copies. An invalid change aborts a batch without
  // partially applying it. Targets are original rows, never implicit matches.
  function apply(rows,changes,now=Date.now()) {
    const byId = new Map(rows.map(r=>[r.id,r]));
    if (byId.size!==rows.length) throw Error("Duplicate row IDs.");
    const changed = new Map(), added = [], seen = new Set();
    const ids = new Set(byId.keys());
    let grants, bases, overlaps;
    for (const change of changes) {
      const {id,label,link,links,reason,add,reset}=change;
      const row=byId.get(id);
      if (!row) throw Error("The original row is missing. Reopen the review.");
      const key=JSON.stringify([id,label]);
      if (seen.has(key)) throw Error("Repeated related charge decision.");
      seen.add(key);
      const actions=["link","links","reason","add","reset"].filter(k=>change[k]!==undefined);
      if (actions.length!==1 || !exactFields(change,["id","label",...actions]) || (reset!==undefined && reset!==true)) {
        throw Error("Choose one action for this charge.");
      }
      if (isGrant(label)) grants??=repeatedGrants(rows,byId,now);
      if (isBase(label)) bases??=baseChecks(rows,byId);
      if (overlapLabels.has(label)) overlaps??=overlapChecks(rows);
      const meter=label===sourceScope ? sourceCheck(row) : isGrant(label) ? grants.get(id) : isBase(label) ? bases.get(id) :
        overlapLabels.has(label) ? overlaps.get(id) : choices(row).find(m=>m.label===label);
      const prior=changed.get(id)||row;
      const checks=(prior.checks||[]).filter(c=>c.label!==label);
      if (reset) {
        if (!prior.checks?.some(c=>c.label===label)) throw Error("No existing decision to clear.");
      } else {
        if (!meter || meter.label!==label) throw Error("Choose a related charge from the current guide.");
        if (meter.overlap && reason===undefined) throw Error("Confirm distinct usage with a reason.");
        if (meter.allowance && reason===undefined) throw Error("Confirm separate allowances with a reason or combine compatible groups.");
        const record={label,owner:meter.token||stamp(row,label)};
        if (reason!==undefined) record.reason=reason;
        else {
          const service=meter.service||row.service, unit=meter.unit;
          function evidence(target) {
            if (!matches({service,unit,row},target)) throw Error(row.service==="OpenAI" ?
              "Choose a matching token unit, model version, deployment, context and region." :
              "Choose another row with the expected service and billing unit. Check the offer and billing region.");
            return {link:target.id,target:stamp(target,label)};
          }
          if (links!==undefined) {
            splitList(links);
            record.links=Array.from(links,targetId=>evidence(byId.get(targetId)));
          } else if (add!==undefined) {
            if (ids.size>=10000) throw Error("A plan supports at most 10,000 rows. Link an existing charge or split the inventory.");
            if (!validId(add) || ids.has(add)) throw Error("Choose a new row ID for the draft.");
            ids.add(add);
            const target=model.validateRow({id:add,name:(label+" · "+row.name).slice(0,128).replace(/[\uD800-\uDBFF]$/u,""),
              service, unit, parentService:row.service, ...companionDefaults(row,meter),
              quantity:null,usage:null,included:0,rate:null,source:"missing"});
            added.push(target);
            Object.assign(record,evidence(target));
          } else Object.assign(record,evidence(byId.get(link)));
        }
        checks.push(record);
      }
      const next={...prior};
      if (checks.length) next.checks=checks;
      else delete next.checks;
      changed.set(id,next);
    }
    // Apply the per-owner limit after all replacements and resets so that
    // the order of independent changes in a batch does not matter.
    for (const row of changed.values()) if (row.checks) row.checks=validate(row.checks,row.id);
    return rows.map(r=>changed.get(r.id)||r).concat(added);
  }

  globalThis.PlanReview=Object.freeze({inspect,apply,mergeAllowance,poolIncluded,grantReview,matches,validate,linkIds,choices,alternative,countCheck,variantKey,companionSku,companionDefaults,allComponents,capacityGuides,unitGuides});
  if (typeof module!=="undefined" && module.exports) module.exports=globalThis.PlanReview;
})();
