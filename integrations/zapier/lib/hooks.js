const { call, inWorkspace, isBlank } = require("./api");

/**
 * An instant trigger on Day One Partner's webhooks (docs/webhooks.md), as a
 * Zapier REST hook: turning the Zap on adds a webhook endpoint for its
 * events, turning it off deletes it. If Zapier ever answers a delivery
 * with 410 Gone, Day One Partner turns that endpoint off by itself.
 */
function hookTrigger({
  key,
  noun,
  label,
  description,
  eventTypes,
  inputFields = [],
  accept,
  list,
  sample,
}) {
  const subscribeHook = async (z, bundle) => {
    const created = await inWorkspace(z, bundle, {
      method: "POST",
      path: "/webhooks",
      body: {
        url: bundle.targetUrl,
        description: `Zapier: ${label}`,
        eventTypes,
      },
    });
    return { endpointId: created.endpoint.id };
  };

  const unsubscribeHook = async (z, bundle) => {
    const { endpointId } = bundle.subscribeData || {};
    if (!endpointId) return {};
    try {
      await inWorkspace(z, bundle, {
        method: "DELETE",
        path: `/webhooks/${encodeURIComponent(endpointId)}`,
      });
    } catch (error) {
      // Already deleted (by hand, or with the workspace) is fine too.
      if (!String(error.message).includes("webhook_endpoint_not_found"))
        throw error;
    }
    return {};
  };

  const perform = (_z, bundle) => {
    const event = bundle.cleanedRequest || {};
    if (!eventTypes.includes(event.type) || !event.data) return [];
    const item = eventItem(event);
    return accept && !accept(item, bundle.inputData || {}) ? [] : [item];
  };

  const performList = async (z, bundle) => {
    const items = await list(z, bundle);
    return items.filter(
      (item) => !accept || accept(item, bundle.inputData || {}),
    );
  };

  return {
    key,
    noun,
    display: { label, description },
    operation: {
      type: "hook",
      inputFields,
      performSubscribe: subscribeHook,
      performUnsubscribe: unsubscribeHook,
      perform,
      performList,
      sample,
    },
  };
}

/** A delivered event as a Zap sees it: the object, and which event it was. */
function eventItem(event) {
  return {
    ...event.data,
    event: {
      id: event.id,
      type: event.type,
      createdAt: event.createdAt,
      livemode: event.livemode,
    },
  };
}

/** A sample as a fetched object, with the event it would come with. */
function asSample(type, object) {
  return {
    ...object,
    event: {
      id: `sample-${object.id}`,
      type,
      createdAt: new Date().toISOString(),
      livemode: true,
    },
  };
}

/** The optional "Program" filter, a dropdown of the workspace's programs. */
const programFilter = {
  key: "programId",
  label: "Program",
  dynamic: "program.id.name",
  required: false,
  helpText:
    "Only this program. Leave empty for every program in the workspace.",
};

const inProgram = (item, inputData) =>
  isBlank(inputData.programId) || item.programId === inputData.programId;

/** The workspace's programs, oldest first. */
async function programs(z, bundle) {
  const { programs: found } = await inWorkspace(z, bundle, {
    method: "GET",
    path: "/programs",
  });
  return found;
}

module.exports = {
  asSample,
  call,
  eventItem,
  hookTrigger,
  inProgram,
  programFilter,
  programs,
};
