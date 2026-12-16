// These examples describe monthly usage per item, with no prices or allowances assumed.
(() => {
  'use strict';
  const pricing = 'https://azure.microsoft.com/en-us/pricing/details/';
  const days = [['One week', 7], ['30 days', 30], ['31 days', 31]];

  function categoryEntries(category) {
    return (name, path, aliases, unit, sku, quantity, usage, hint, check, examples) => ({
      name, category, unit, sku, quantity, usage, hint, check, aliases, url: pricing + path + '/',
      ...(examples ? { examples } : {})
    });
  }
  const ai = categoryEntries('AI');
  const web = categoryEntries('Web & integration');
  const iot = categoryEntries('IoT');

  globalThis.AppCatalog = Object.freeze([
    ai('OpenAI', 'azure-openai', ['Azure OpenAI Service', 'AOAI', 'GPT'],
      'million uncached input tokens', 'Global Standard text input', 'Deployments', 'Millions of uncached input tokens per deployment',
      'Subtract cached tokens from the monthly input total in each deployment’s usage logs. Divide by 1,000,000.',
      'Match the model, version, deployment, context band and region. Add cached input and output separately. Exclude cache creation fees from cached reads.',
      [['500,000 uncached tokens', 0.5], ['10,000 prompts × 800 uncached tokens', 8]]),

    ai('AI Search', 'search', ['Cognitive Search', 'Foundry IQ', 'Microsoft.Search/searchServices'],
      'search unit-hour', 'Standard S1 dedicated', 'Search units', 'Hours per search unit',
      'Multiply replicas by partitions in the scale settings. Two replicas and three partitions need six search units.',
      'Split periods with different capacity. Add semantic ranking, image extraction and model usage separately.'),

    ai('AI Document Intelligence', 'document-intelligence', ['Form Recognizer', 'Document Intelligence'],
      '1K pages', 'S0 prebuilt invoice', 'Resources', 'Thousands of pages per resource',
      'Sum the pages analyzed by the invoice model, including repeat submissions. Divide by 1,000.',
      'Separate batch jobs, custom models and add-ons such as query fields.',
      [['500 single-page invoices', 0.5], ['2,000 invoices × 3 pages', 6]]),

    ai('Machine Learning', 'machine-learning', ['Azure ML', 'AzureML', 'Microsoft.MachineLearningServices/workspaces'],
      'node-hour', 'Training compute VM', 'Compute nodes', 'Hours per node',
      'Group nodes by VM size and priority. Use cluster allocation history to include time between jobs while nodes stay running.',
      'Use the underlying VM rate once. Add storage, registry and endpoint compute where applicable.'),

    ai('AI Speech', 'speech', ['Speech Services', 'Speech to Text', 'Speech'],
      'audio hour', 'Standard real-time transcription', 'Resources', 'Audio hours per resource',
      'Sum the audio seconds submitted for real-time transcription and divide by 3,600.',
      'Price batch transcription, speech synthesis and custom endpoint hosting separately.',
      [['120 clips × 30 seconds', 1], ['600 calls × 5 minutes', 50]]),

    ai('AI Vision', 'computer-vision', ['Computer Vision', 'Image Analysis'],
      '1K transactions', 'S1 image analysis', 'Resources', 'Thousands of transactions per resource',
      'Read the transaction count for the selected analysis features and divide by 1,000. One image can trigger several transactions.',
      'Check the feature group and volume band. Separate image analysis from text recognition.',
      [['500 transactions', 0.5], ['25,000 transactions', 25]]),

    ai('AI Language', 'language', ['Text Analytics', 'Language Service'],
      '1K text records', 'Standard sentiment analysis', 'Resources', 'Thousands of text records per resource',
      'Count each started block of 1,000 characters per document for sentiment analysis. Divide total records by 1,000.',
      'Count other features separately, even when the same request runs several analyses.',
      [['500 single-record reviews', 0.5], ['5,000 reviews × 2 records', 10]]),

    ai('AI Translator', 'translator', ['Translator', 'Translator Text'],
      'million characters', 'S1 standard text translation', 'Resources', 'Millions of characters per resource',
      'Count source characters once for each target language in your request logs. Divide by 1,000,000.',
      'Separate document translation, custom model training and hosting.',
      [['250,000 characters × 1 language', 0.25], ['1 million characters × 3 languages', 3]]),

    ai('AI Content Safety', 'content-safety', ['Content Safety'],
      '1K text records', 'Standard text analysis', 'Resources', 'Thousands of text records per resource',
      'Round each text submission up to a whole 1,000-character record. Add the records and divide by 1,000.',
      'Use the image meter for image analysis. Check which safety checks your model deployment already includes.',
      [['2,000 single-record inputs', 2], ['4,000 inputs × 3 records', 12]]),

    ai('AI Video Indexer', 'video-indexer', ['Video Indexer', 'Microsoft.VideoIndexer/accounts'],
      'input minute', 'Standard video indexing', 'Accounts', 'Input minutes per account',
      'Add the lengths in minutes of files submitted under the same video preset. Include files indexed again.',
      'Check audio analysis and storage costs separately. Match the rate to the selected analysis level.',
      [['10 clips × 3 minutes', 30], ['40 recordings × 45 minutes', 1800]]),

    ai('AI Content Understanding', 'content-understanding', ['Content Understanding'],
      '1K pages', 'Standard document extraction', 'Analyzers', 'Thousands of pages per analyzer',
      'Filter analyzer logs to standard document extraction. Add the pages processed and divide by 1,000.',
      'Add context processing and generative model tokens separately. Audio and video use time-based meters.',
      [['100 reports × 5 pages', 0.5], ['500 reports × 20 pages', 10]]),

    ai('Bot Service', 'bot-services', ['AI Bot Service', 'Azure Bot', 'Microsoft.BotService/botServices'],
      '1K messages', 'S1 premium channels', 'Bots', 'Thousands of premium messages per bot',
      'Filter channel traffic to premium channels and divide the monthly message count by 1,000.',
      'Exclude standard channels from this meter. Add app hosting and AI calls separately.',
      [['5,000 messages', 5], ['1,000 conversations × 20 messages', 20]]),

    ai('Foundry Agent Service', 'foundry-agent-service', ['AI Foundry Agent Service', 'Hosted Agents'],
      'vCPU-hour', 'Hosted agent CPU', 'Agent deployments', 'vCPU-hours per deployment',
      'For managed hosting, multiply allocated vCPUs by running hours for each session. Sum across sessions per deployment. Count idle time until suspension. Exclude suspended time.',
      'Price allocated memory in GiB-hours for the same sessions. Check model tokens, tools and monitoring separately. Hosted on AKS needs a different offer.',
      [['0.5 vCPU × 240 session-hours', 120], ['100 sessions × 2 vCPUs × 0.5 hours', 100]]),

    web('Logic Apps', 'logic-apps', ['Logic Apps Consumption', 'Microsoft.Logic/workflows'],
      'action execution', 'Consumption built-in actions', 'Workflows', 'Action executions per workflow',
      'In run history, count executed built-in steps, including repeats inside loops and retries. Multiply typical executions by monthly runs.',
      'Include billable triggers. Price managed connector calls and data retention separately.',
      [['500 runs × 4 actions', 2000], ['10,000 runs × 8 actions', 80000]]),

    web('Integration Accounts', 'logic-apps', ['Integration Account', 'Microsoft.Logic/integrationAccounts'],
      'account-hour', 'Standard integration account', 'Integration accounts', 'Hours per account',
      'Count provisioned hours from creation to deletion in the account’s region. One pricing month represents 730 hours.',
      'Count each shared account once. Add Logic Apps executions, connector calls and Premium storage separately.'),

    web('API Management', 'api-management', ['APIM', 'Microsoft.ApiManagement/service'],
      '10K API operations', 'Consumption', 'Gateways', 'Groups of 10,000 operations per gateway',
      'Sum the API operations per gateway and divide by 10,000. One GraphQL request can contain several operations.',
      'Apply the subscription allowance once. Use the matching capacity meter for dedicated tiers.',
      [['250,000 operations', 25], ['3 million operations', 300]]),

    web('Event Grid', 'event-grid', ['EventGrid', 'Microsoft.EventGrid/topics', 'Microsoft.EventGrid/systemTopics'],
      'million operations', 'Basic', 'Topics', 'Millions of operations per topic',
      'Count publishes, delivery attempts and advanced filtering in 64 KB increments. Divide monthly operations by 1,000,000.',
      'Include retries and delivery to multiple subscribers. Standard namespaces have separate throughput charges.',
      [['500,000 operations', 0.5], ['5 million operations', 5]]),

    web('App Configuration', 'app-configuration', ['App Config', 'Microsoft.AppConfiguration/configurationStores'],
      'store-day', 'Standard', 'Configuration stores', 'Days per store',
      'List the days each store was provisioned. Count a shared store once across all consuming apps.',
      'Check the daily request allowance and add excess requests and replicas separately.', days),

    web('Static Web Apps', 'app-service/static', ['Static Web App', 'SWA', 'Microsoft.Web/staticSites'],
      'app-month', 'Standard', 'Static apps', 'Months per app',
      'Enter 1 for a 730-hour Standard app-month. For a different period divide active hours, including fractional hours, by 730.',
      'Check shared bandwidth overage, enterprise edge and any linked backend charges.'),

    web('SignalR Service', 'signalr-service', ['SignalR', 'Microsoft.SignalRService/SignalR'],
      'unit-day', 'Standard', 'SignalR units', 'Days per unit',
      'Check the scale history for provisioned SignalR units. Group units with the same schedule and split out temporary capacity.',
      'Check outbound messages against the daily allowance per unit. A broadcast can reach many connections.', days),

    web('Web PubSub', 'web-pubsub', ['WebPubSub', 'Microsoft.SignalRService/WebPubSub'],
      'unit-day', 'Standard', 'Web PubSub units', 'Days per unit',
      'Read provisioned units from the scale history. Convert each unit’s active seconds to days by dividing by 86,400.',
      'Check billable message volume and daily allowances. Large payloads can count as multiple messages.', days),

    web('Communication Services', 'communication-services', ['ACS', 'Microsoft.Communication/communicationServices'],
      'user-minute', 'Voice and video over IP', 'Calling apps', 'User-minutes per app',
      'Sum connected minutes for billable participants in each call. Two users on a 15-minute call contribute 30 user-minutes.',
      'Check eligibility. Onboarding restrictions for retiring services began 23 October 2026. Standalone retirement is due 30 September 2028. Check Teams and Dynamics scenarios separately.',
      [['50 calls × 2 users × 10 minutes', 1000], ['200 calls × 3 users × 20 minutes', 12000]]),

    web('Notification Hubs', 'notification-hubs', ['Notification Hub', 'Microsoft.NotificationHubs/namespaces'],
      'namespace-month', 'Standard base charge', 'Namespaces', 'Months per namespace',
      'Group hubs by their parent namespace. Use the billing dates for the namespace’s selected tier.',
      'Use gross pushes across the subscription for this tier. Check availability zone and Private Link fees.'),

    web('Relay', 'service-bus', ['Hybrid Connections', 'Microsoft.Relay/namespaces'],
      'listener-month', 'Hybrid Connections', 'Listeners', 'Months per listener',
      'Count each running Hybrid Connections listener. Divide its billed hours by 730 to get listener-months. Check partial hours against usage records.',
      'Share the monthly 5 GB transfer allowance across all eligible listener units.'),

    web('Fluid Relay', 'fluid-relay', ['Azure Fluid Relay', 'Microsoft.FluidRelay/fluidRelayServers'],
      'million inbound operations', 'Operations in', 'Servers', 'Millions of inbound operations per server',
      'Find the operations sent from clients to each Fluid Relay server. Divide the monthly total by 1,000,000.',
      'Add outbound operations, client connectivity minutes and stored data separately.',
      [['250,000 incoming operations', 0.25], ['10 million incoming operations', 10]]),

    iot('IoT Hub', 'iot-hub', ['IoT Hubs', 'Microsoft.Devices/IotHubs'],
      'hub unit-month', 'Standard S1', 'Hub units', 'Months per hub unit',
      'Use provisioned units from the hub’s scale settings. Check peak daily traffic against the tier’s message size and quota.',
      'Check throughput limits as well as daily volume. Price provisioning and device updates separately.'),

    iot('IoT Hub Device Provisioning Service', 'iot-hub', ['DPS', 'Device Provisioning Service', 'Microsoft.Devices/provisioningServices'],
      '1K operations', 'S1 provisioning', 'Provisioning services', 'Thousands of operations per service',
      'Add registrations, repeat registrations, enrollment changes and queries from service logs. Divide by 1,000.',
      'Include devices that reconnect through provisioning. Use the IoT Hub row for hub capacity.',
      [['500 operations', 0.5], ['12,000 operations', 12]]),

    iot('Device Update for IoT Hub', 'iot-hub', ['Device Update', 'Microsoft.DeviceUpdate/accounts'],
      'device-month', 'Standard device charge', 'Managed devices', 'Months per device',
      'Use the Device Update inventory to group devices managed for the same billing period. Count each device once per period.',
      'Add the tenant charge for each Device Update instance and the associated IoT Hub capacity.'),

    iot('IoT Operations', 'iot-operations', ['Azure IoT Operations', 'Microsoft.IoTOperations/instances'],
      'node-hour', 'Essentials', 'Nodes', 'Hours per node',
      'Check workload placement on each Arc-enabled cluster. Count hours on nodes running IoT Operations for each instance.',
      'Separate Device Registry charges and underlying cluster infrastructure.'),

    iot('Device Registry', 'iot-operations', ['Azure Device Registry', 'Microsoft.DeviceRegistry/assets'],
      'asset-hour', 'IoT Operations registered asset', 'Registered assets', 'Hours per asset',
      'Use asset creation and removal times to calculate registered hours. Include billable discovered assets.',
      'Price registered devices and IoT Operations nodes on their own meters.'),

    iot('Digital Twins', 'digital-twins', ['Azure Digital Twins', 'Microsoft.DigitalTwins/digitalTwinsInstances'],
      'million operations', 'Twin operations', 'Instances', 'Millions of operations per instance',
      'Use each instance’s metered operation count, including twin and relationship updates. Divide the monthly total by 1,000,000.',
      'Record messages and query units separately. Check how payload size affects metered operations.',
      [['250,000 operations', 0.25], ['100,000 operations × 30 days', 3]]),

    iot('Maps', 'azure-maps', ['Azure Maps', 'Microsoft.Maps/accounts'],
      '1K transactions', 'Gen2 routing', 'Maps accounts', 'Thousands of routing transactions per account',
      'Filter the account’s usage report to routing transactions. Divide the total by 1,000 and check batch requests for multiple routes.',
      'Check the routing allowance and volume band. Price map tiles, traffic and search separately.',
      [['500 routing transactions', 0.5], ['20,000 routing transactions', 20]]),

    iot('IoT Central', 'iot-central', ['Azure IoT Central', 'Microsoft.IoTCentral/iotApps'],
      'device-month', 'Standard tier 1', 'Active devices', 'Months per active device',
      'For a fixed window count constant paid devices after two free per app. Check the exact hours on the SKU. For changing hourly peaks use device-hours.',
      'Check the app’s included devices and shared message allocation. Add excess messages separately.')
  ]);
  if (typeof module !== 'undefined' && module.exports) module.exports = globalThis.AppCatalog;
})();
