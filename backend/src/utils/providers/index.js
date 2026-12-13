const famgateway = require("./famgateway");
const upigateway = require("./upigateway");

const providers = { famgateway, upigateway };

/** Provider used for NEW payments. Set PAYMENT_PROVIDER=upigateway to switch. */
function active() {
  const name = String(process.env.PAYMENT_PROVIDER || "upigateway").toLowerCase();
  return providers[name] || upigateway;
}

/** Provider that created an existing order (old orders have no provider). */
function forOrder(rec) {
  return providers[rec?.provider] || upigateway;
}

module.exports = { providers, active, forOrder };
