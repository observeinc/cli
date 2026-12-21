import { buildApplication, run } from "@stricli/core";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { app, routes } from "../app";
import {
  createListRunner,
  defineListCommand,
  getListSpec,
  isListKitCommand,
  type ListCommandSpec,
  type ListKitFlags,
} from "../lib/list-command";
import { createMockContext, suppressAnsiColor } from "../test-helpers";

suppressAnsiColor();

/**
 * `list` routes that stay off the list kit, each with the reason. A new list
 * route must use the kit (`bun run new-command <resource> <command> --list`
 * scaffolds one); it must not be added here.
 */
export const EXEMPT_LIST_ROUTES: Record<string, string> = {
  "auth profile list":
    "Local profiles: the json is an object keyed by profile name, with custom lines.",
  "dataset correlation-tag list":
    "Positional <datasetId>, a json envelope with an optional note, a csv projection, a stderr note and a title line.",
  "skill list":
    "Two modes with different row shapes and columns, so the empty csv header differs by mode. Local validation errors have no `Error:` prefix. The remote table hint uses the page before `--match` filtering and only follows a non-empty table.",
  "inbound-share table list":
    "Three paths (tracked across shares, tracked in one share, untracked) with different columns. The untracked table ends with a `Track one with: ...` footer instead of a page hint. Validation and 404 lines have no `Error:` prefix.",
  "apm service-health list":
    "Added after the list kit; migrating it onto the kit is a follow-up.",
  "apm service-alert list":
    "Added after the list kit; migrating it onto the kit is a follow-up.",
  "apm service-monitor list":
    "Added after the list kit; migrating it onto the kit is a follow-up.",
};

interface Entry {
  name: { original: string };
  target: Target;
}

interface Target {
  getAllEntries?: () => readonly Entry[];
}

/** Every command in the route tree, by its space-separated path. */
function allRoutes(): Map<string, Target> {
  const found = new Map<string, Target>();
  const walk = (map: Target, prefix: string[]) => {
    for (const entry of map.getAllEntries?.() ?? []) {
      const path = [...prefix, entry.name.original];
      if (typeof entry.target.getAllEntries === "function") {
        walk(entry.target, path);
      } else {
        found.set(path.join(" "), entry.target);
      }
    }
  };
  walk(routes as unknown as Target, []);
  return found;
}

const ALL_ROUTES = allRoutes();

/** The routes whose last word is `list`: each is on the kit or exempt. */
const LIST_ROUTES = new Map(
  [...ALL_ROUTES].filter(([route]) => route.split(" ").at(-1) === "list"),
);

/**
 * Every list-kit command, wherever it sits: a kit command that is not named
 * `list` (for example one scaffolded with `new-command <resource> <name> --list`)
 * gets the same shared checks and needs a FIXTURES entry too.
 */
const KIT_ROUTES = [...ALL_ROUTES].filter(([, target]) =>
  isListKitCommand(target),
);

/**
 * What a kit route needs for the shared checks below: the exact json and csv
 * for its `exampleRow`, and the header of an empty csv result. A route whose
 * pagination depends on its flags also lists `modes`, each a flag set and what
 * it resolves to. A route whose spec has a `json` hook also gives `emptyJson`.
 */
interface Fixture {
  json: string;
  csv: string;
  emptyCsv: string;
  /** The json of an empty result; required exactly when the spec has a `json` hook. */
  emptyJson?: string;
  modes?: { name: string; flags: Partial<ListKitFlags>; paginates: boolean }[];
}

const APM_INTERVAL = {
  startTime: "2026-07-03T00:00:00.000Z",
  endTime: "2026-07-03T01:00:00.000Z",
};

const APM_SERVICE = {
  serviceName: "checkout",
  environment: "prod",
  serviceNamespace: null,
  type: null,
  language: null,
  redMetrics: {
    interval: APM_INTERVAL,
    invocationRatePerSecond: 12.5,
    errorRatePerSecond: 0.1,
    durationP95Seconds: 0.234,
  },
  related: { correlationTags: {}, metrics: [] },
};

const APM_ENVIRONMENT = {
  environment: "prod",
  serviceNamespaces: ["shop", "payments"],
  truncated: false,
};

/** The whole APM response, which is what `--json` prints for the APM lists. */
function apmJson(rows: object, totalCount: number): string {
  return (
    JSON.stringify(
      {
        interval: APM_INTERVAL,
        ...rows,
        meta: { totalCount, limit: 100, offset: 0 },
      },
      null,
      2,
    ) + "\n"
  );
}

const FIXTURES: Record<string, Fixture> = {
  "dataset list": {
    json: [
      "[",
      "  {",
      '    "id": "41000001",',
      '    "label": "Logs/Application",',
      '    "description": "Application logs",',
      '    "icon": "",',
      '    "kind": "Event",',
      '    "primaryKey": [],',
      '    "correlationTags": [],',
      '    "isView": false,',
      '    "createdAt": "2026-01-01T00:00:00Z",',
      '    "updatedAt": "2026-01-02T00:00:00Z"',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,label,description,icon,kind,primaryKey,correlationTags,isView,createdAt,updatedAt",
      "41000001,Logs/Application,Application logs,,Event,[],[],false,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z",
      "",
    ].join("\n"),
    emptyCsv: "id,label,kind,description\n",
  },
  "dashboard list": {
    json: [
      "[",
      "  {",
      '    "id": "41217002",',
      '    "schemaVersion": 2,',
      '    "name": "Service overview",',
      '    "description": null,',
      '    "createdAt": "2026-01-01T00:00:00Z",',
      '    "updatedAt": "2026-01-02T00:00:00Z",',
      '    "createdBy": {',
      '      "id": "1",',
      '      "label": "Ada Lovelace"',
      "    },",
      '    "updatedBy": {',
      '      "id": "1",',
      '      "label": "Ada Lovelace"',
      "    },",
      '    "managedBy": null,',
      '    "visibility": "Listed",',
      '    "objectTags": {},',
      '    "definition": null',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,schemaVersion,name,description,createdAt,updatedAt,createdBy,updatedBy,managedBy,visibility,objectTags,definition",
      '41217002,2,Service overview,,2026-01-01T00:00:00Z,2026-01-02T00:00:00Z,"{""id"":""1"",""label"":""Ada Lovelace""}","{""id"":""1"",""label"":""Ada Lovelace""}",,Listed,{},',
      "",
    ].join("\n"),
    emptyCsv: "id,name,description,visibility,createdAt,updatedAt\n",
  },
  "inbound-share list": {
    json: [
      "[",
      "  {",
      '    "id": "41000100",',
      '    "shareName": "ORDERS_SHARE",',
      '    "label": "Orders share",',
      '    "providerType": "Snowflake",',
      '    "providerAccount": "ACME.PROD",',
      '    "status": {',
      '      "state": "Active",',
      '      "health": "Healthy"',
      "    },",
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-10-01T00:00:00Z",',
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedAt": "2026-10-01T00:00:00Z",',
      '    "tableCount": 2',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,shareName,label,providerType,providerAccount,status,createdBy,createdAt,updatedBy,updatedAt,tableCount",
      '41000100,ORDERS_SHARE,Orders share,Snowflake,ACME.PROD,"{""state"":""Active"",""health"":""Healthy""}","{""id"":""1""}",2026-10-01T00:00:00Z,"{""id"":""1""}",2026-10-01T00:00:00Z,2',
      "",
    ].join("\n"),
    emptyCsv: "id,label,shareName,providerAccount,tableCount\n",
  },
  "alert list": {
    json: [
      "[",
      "  {",
      '    "id": "41000301",',
      '    "start": "2026-07-01T00:00:00Z",',
      '    "end": null,',
      '    "detectedStart": null,',
      '    "detectedEnd": null,',
      '    "status": "Active",',
      '    "level": "Critical",',
      '    "groupingHash": "h1",',
      '    "capturedValues": [],',
      '    "context": [],',
      '    "monitorVersion": "1",',
      '    "monitor": {',
      '      "id": "41000200",',
      '      "record": {',
      '        "name": "High CPU",',
      '        "label": "High CPU",',
      '        "description": null',
      "      }",
      "    },",
      '    "muted": false',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,start,end,detectedStart,detectedEnd,status,level,groupingHash,capturedValues,context,monitorVersion,monitor,muted",
      '41000301,2026-07-01T00:00:00Z,,,,Active,Critical,h1,[],[],1,"{""id"":""41000200"",""record"":{""name"":""High CPU"",""label"":""High CPU"",""description"":null}}",false',
      "",
    ].join("\n"),
    emptyCsv: "id,level,status,monitorName,start,end,muted\n",
  },
  "ingest-token list": {
    json: [
      "[",
      "  {",
      '    "id": "ds1exampletoken",',
      '    "name": "checkout",',
      '    "description": "Checkout service",',
      '    "disabled": false,',
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-01-01T00:00:00Z",',
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedAt": "2026-01-02T00:00:00Z"',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,name,description,disabled,createdBy,createdAt,updatedBy,updatedAt",
      'ds1exampletoken,checkout,Checkout service,false,"{""id"":""1""}",2026-01-01T00:00:00Z,"{""id"":""1""}",2026-01-02T00:00:00Z',
      "",
    ].join("\n"),
    emptyCsv:
      "id,name,description,status,createdAt,updatedAt,firstUsed,lastUsed,lastIngest\n",
  },
  "metric list": {
    json: [
      "[",
      "  {",
      '    "datasetId": "41000401",',
      '    "metric": {',
      '      "name": "http_requests_total",',
      '      "nameWithPath": "http_requests_total (Metrics/HTTP)",',
      '      "description": "Requests served",',
      '      "type": "CumulativeCounter",',
      '      "unit": "",',
      '      "aggregate": "sum",',
      '      "rollup": "rate",',
      '      "state": "Active",',
      '      "interval": null,',
      '      "userDefined": false',
      "    }",
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "datasetId,metric",
      '41000401,"{""name"":""http_requests_total"",""nameWithPath"":""http_requests_total (Metrics/HTTP)"",""description"":""Requests served"",""type"":""CumulativeCounter"",""unit"":"""",""aggregate"":""sum"",""rollup"":""rate"",""state"":""Active"",""interval"":null,""userDefined"":false}"',
      "",
    ].join("\n"),
    emptyCsv:
      "name,datasetId,nameWithPath,description,type,unit,aggregate,rollup\n",
  },
  "monitor list": {
    json: [
      "[",
      "  {",
      '    "id": "41000200",',
      '    "name": "High CPU",',
      '    "label": "High CPU",',
      '    "description": null,',
      '    "disabled": false,',
      '    "ruleKind": "Threshold",',
      '    "monitorVersion": "1",',
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-01-01T00:00:00Z",',
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedAt": "2026-01-02T00:00:00Z",',
      '    "disabledDetail": null,',
      '    "scheduled": false,',
      '    "rollupStatus": "Running",',
      '    "health": "Running",',
      '    "governorState": null,',
      '    "alertState": "Never",',
      '    "aiTriagingMode": null,',
      '    "muteState": "NotMuted",',
      '    "mutedUntil": null,',
      '    "muteCount": 0,',
      '    "lastErrorTime": null,',
      '    "lastAlarmTime": null,',
      '    "lastWarnTime": null,',
      '    "managedBy": null,',
      '    "objectTags": {}',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,name,label,description,disabled,ruleKind,monitorVersion,createdBy,createdAt,updatedBy,updatedAt,disabledDetail,scheduled,rollupStatus,health,governorState,alertState,aiTriagingMode,muteState,mutedUntil,muteCount,lastErrorTime,lastAlarmTime,lastWarnTime,managedBy,objectTags",
      '41000200,High CPU,High CPU,,false,Threshold,1,"{""id"":""1""}",2026-01-01T00:00:00Z,"{""id"":""1""}",2026-01-02T00:00:00Z,,false,Running,Running,,Never,,NotMuted,,0,,,,,{}',
      "",
    ].join("\n"),
    emptyCsv: "id,name,description,ruleKind,disabled\n",
    modes: [{ name: "default", flags: {}, paginates: true }],
  },
  "monitor mute list": {
    json: [
      "[",
      "  {",
      '    "id": "41000500",',
      '    "label": "Snooze checkout",',
      '    "description": null,',
      '    "target": {',
      '      "kind": "Monitors",',
      '      "monitors": [',
      "        {",
      '          "id": "42"',
      "        }",
      "      ]",
      "    },",
      '    "schedule": {',
      '      "kind": "OneTime",',
      '      "oneTime": {',
      '        "startTime": "2026-07-01T00:00:00Z",',
      '        "endTime": "2026-07-02T00:00:00Z"',
      "      },",
      '      "recurring": null',
      "    },",
      '    "filter": null,',
      '    "startTime": "2026-07-01T00:00:00Z",',
      '    "endTime": "2026-07-02T00:00:00Z",',
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-06-30T00:00:00Z",',
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedAt": "2026-06-30T00:00:00Z"',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,label,description,target,schedule,filter,startTime,endTime,createdBy,createdAt,updatedBy,updatedAt",
      '41000500,Snooze checkout,,"{""kind"":""Monitors"",""monitors"":[{""id"":""42""}]}","{""kind"":""OneTime"",""oneTime"":{""startTime"":""2026-07-01T00:00:00Z"",""endTime"":""2026-07-02T00:00:00Z""},""recurring"":null}",,2026-07-01T00:00:00Z,2026-07-02T00:00:00Z,"{""id"":""1""}",2026-06-30T00:00:00Z,"{""id"":""1""}",2026-06-30T00:00:00Z',
      "",
    ].join("\n"),
    emptyCsv: "id,label,target,monitors,schedule,start,end\n",
  },
  "source-dataset list": {
    json: [
      "[",
      "  {",
      '    "id": "41000001",',
      '    "label": "Logs/checkout",',
      '    "isSource": true,',
      '    "description": "checkout logs",',
      '    "icon": null,',
      '    "objectTags": {},',
      '    "contentType": "Log",',
      '    "correlationTags": [],',
      '    "fieldList": [],',
      '    "dataSource": {',
      '      "kind": "Ingest",',
      '      "ingest": {',
      '        "storage": "Native",',
      '        "schemaType": "OtelLogs",',
      '        "iceberg": null,',
      '        "metadataDataset": null',
      "      },",
      '      "shareIn": null',
      "    },",
      '    "dataRetentionDays": null,',
      '    "effectiveDataRetentionDays": 30,',
      '    "accelerationType": "InsertOnly",',
      '    "accelerationState": "Accelerated",',
      '    "ingestStatus": "Receiving",',
      '    "sharedSourceDatasets": [],',
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-10-01T00:00:00Z",',
      '    "updatedAt": "2026-10-01T00:00:00Z"',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,label,isSource,description,icon,objectTags,contentType,correlationTags,fieldList,dataSource,dataRetentionDays,effectiveDataRetentionDays,accelerationType,accelerationState,ingestStatus,sharedSourceDatasets,createdBy,updatedBy,createdAt,updatedAt",
      '41000001,Logs/checkout,true,checkout logs,,{},Log,[],[],"{""kind"":""Ingest"",""ingest"":{""storage"":""Native"",""schemaType"":""OtelLogs"",""iceberg"":null,""metadataDataset"":null},""shareIn"":null}",,30,InsertOnly,Accelerated,Receiving,[],"{""id"":""1""}","{""id"":""1""}",2026-10-01T00:00:00Z,2026-10-01T00:00:00Z',
      "",
    ].join("\n"),
    emptyCsv:
      "id,label,type,storage,status,description,createdAt,updatedAt,observationsLastHour,bytesLastHour,lastIngest\n",
  },
  "storage-integration list": {
    json: [
      "[",
      "  {",
      '    "id": "41000600",',
      '    "createdBy": {',
      '      "id": "1"',
      "    },",
      '    "createdAt": "2026-10-01T00:00:00Z",',
      '    "updatedBy": {',
      '      "id": "1"',
      "    },",
      '    "updatedAt": "2026-10-01T00:00:00Z",',
      '    "name": "lake",',
      '    "type": "Iceberg",',
      '    "storageProvider": "S3",',
      '    "awsConfig": null',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,createdBy,createdAt,updatedBy,updatedAt,name,type,storageProvider,awsConfig",
      '41000600,"{""id"":""1""}",2026-10-01T00:00:00Z,"{""id"":""1""}",2026-10-01T00:00:00Z,lake,Iceberg,S3,',
      "",
    ].join("\n"),
    emptyCsv: "id,name,type,provider,createdAt,updatedAt\n",
  },
  "tag list": {
    json: [
      "[",
      "  {",
      '    "name": "service.name",',
      '    "values": [',
      '      "checkout",',
      '      "cart"',
      "    ]",
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: ["name,values", 'service.name,"[""checkout"",""cart""]"', ""].join(
      "\n",
    ),
    emptyCsv: "name,values\n",
  },
  "tag-key list": {
    json: [
      "[",
      "  {",
      '    "name": "service.name",',
      '    "values": [',
      '      "checkout",',
      '      "cart"',
      "    ]",
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: ["name,values", 'service.name,"[""checkout"",""cart""]"', ""].join(
      "\n",
    ),
    emptyCsv: "name,values\n",
  },
  "apm service list": {
    json: apmJson({ services: [APM_SERVICE] }, 1),
    emptyJson: apmJson({ services: [] }, 0),
    csv: [
      "serviceName,environment,serviceNamespace,type,language,redMetrics,related",
      'checkout,prod,,,,"{""interval"":{""startTime"":""2026-07-03T00:00:00.000Z"",""endTime"":""2026-07-03T01:00:00.000Z""},""invocationRatePerSecond"":12.5,""errorRatePerSecond"":0.1,""durationP95Seconds"":0.234}","{""correlationTags"":{},""metrics"":[]}"',
      "",
    ].join("\n"),
    emptyCsv:
      "serviceName,environment,serviceNamespace,type,language,invocationRatePerSecond,errorRatePerSecond,durationP95Seconds\n",
    modes: [{ name: "default", flags: {}, paginates: true }],
  },
  "apm environment list": {
    json: apmJson({ environments: [APM_ENVIRONMENT] }, 1),
    emptyJson: apmJson({ environments: [] }, 0),
    csv: [
      "environment,serviceNamespaces,truncated",
      'prod,"[""shop"",""payments""]",false',
      "",
    ].join("\n"),
    emptyCsv: "environment,serviceNamespaces,truncated\n",
    modes: [{ name: "default", flags: {}, paginates: true }],
  },
  "datastream list": {
    json: [
      "[",
      "  {",
      '    "id": "41000700",',
      '    "name": "checkout",',
      '    "description": "Checkout service",',
      '    "disabled": false,',
      '    "directWrite": null',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,name,description,disabled,directWrite",
      "41000700,checkout,Checkout service,false,",
      "",
    ].join("\n"),
    emptyCsv: "id,name\n",
    emptyJson: "[]\n",
  },
  "data-connection list": {
    json: [
      "[",
      "  {",
      '    "id": "41000800",',
      '    "name": "aws-prod",',
      '    "workspaceId": "41000001",',
      '    "moduleID": "observeinc/connection/aws",',
      '    "version": "1.0.0",',
      '    "datasources": []',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: [
      "id,name,workspaceId,moduleID,version,datasources",
      "41000800,aws-prod,41000001,observeinc/connection/aws,1.0.0,[]",
      "",
    ].join("\n"),
    emptyCsv: "id,name\n",
    emptyJson: "[]\n",
  },
  "tag-value list": {
    json: [
      "[",
      "  {",
      '    "name": "service.name",',
      '    "value": "checkout",',
      '    "kind": "Correlation"',
      "  }",
      "]",
      "",
    ].join("\n"),
    csv: ["name,value,kind", "service.name,checkout,Correlation", ""].join(
      "\n",
    ),
    emptyCsv: "name,value\n",
  },
};

describe("list route enumeration", () => {
  test("finds the list routes", () => {
    expect(LIST_ROUTES.has("dataset list")).toBe(true);
    expect(LIST_ROUTES.size).toBeGreaterThan(10);
  });

  test("every list route is on the kit or in EXEMPT_LIST_ROUTES", () => {
    const missing = [...LIST_ROUTES.keys()].filter(
      (route) =>
        !isListKitCommand(LIST_ROUTES.get(route)) &&
        !(route in EXEMPT_LIST_ROUTES),
    );
    expect(missing).toEqual([]);
  });

  test("EXEMPT_LIST_ROUTES is pinned to seven routes", () => {
    expect(Object.keys(EXEMPT_LIST_ROUTES).sort()).toEqual([
      "apm service-alert list",
      "apm service-health list",
      "apm service-monitor list",
      "auth profile list",
      "dataset correlation-tag list",
      "inbound-share table list",
      "skill list",
    ]);
    for (const reason of Object.values(EXEMPT_LIST_ROUTES)) {
      expect(reason.length).toBeGreaterThan(20);
    }
  });

  test("EXEMPT_LIST_ROUTES holds only real routes that are not on the kit", () => {
    const stale = Object.keys(EXEMPT_LIST_ROUTES).filter(
      (route) =>
        !LIST_ROUTES.has(route) || isListKitCommand(LIST_ROUTES.get(route)),
    );
    expect(stale).toEqual([]);
  });

  test("the APM, datastream and data-connection lists are on the kit", () => {
    const routes = KIT_ROUTES.map(([route]) => route);
    const missing = [
      "apm environment list",
      "apm service list",
      "data-connection list",
      "datastream list",
    ].filter((route) => !routes.includes(route));
    expect(missing).toEqual([]);
  });

  test("the dataset, dashboard and inbound-share lists are on the kit", () => {
    const routes = KIT_ROUTES.map(([route]) => route);
    const missing = [
      "dashboard list",
      "dataset list",
      "inbound-share list",
    ].filter((route) => !routes.includes(route));
    expect(missing).toEqual([]);
  });

  test("the search-family lists are on the kit", () => {
    const routes = KIT_ROUTES.map(([route]) => route);
    const missing = [
      "alert list",
      "ingest-token list",
      "metric list",
      "monitor list",
      "monitor mute list",
      "source-dataset list",
      "storage-integration list",
      "tag list",
      "tag-key list",
      "tag-value list",
    ].filter((route) => !routes.includes(route));
    expect(missing).toEqual([]);
  });

  test("every kit route has a fixture, and every fixture a kit route", async () => {
    const kit = KIT_ROUTES.map(([route]) => route).sort();
    const missing = kit.filter((route) => !(route in FIXTURES));
    if (missing.length > 0) {
      // Print what the route produces now, to paste into FIXTURES once checked.
      const lines: string[] = [];
      for (const route of missing) {
        const command = ALL_ROUTES.get(route);
        const spec = getListSpec(command);
        if (!command || !spec) continue;
        const page = { rows: [spec.exampleRow as unknown], total: 1 };
        const empty = { rows: [], total: 0 };
        const json = await runWithPage(command, page, { json: true });
        const csv = await runWithPage(command, page, { format: "csv" });
        const emptyCsv = await runWithPage(command, empty, { format: "csv" });
        lines.push(
          `${route} has no entry in FIXTURES. Check these, then add them:`,
          `  json: ${JSON.stringify(json.stdout)}`,
          `  csv: ${JSON.stringify(csv.stdout)}`,
          `  emptyCsv: ${JSON.stringify(emptyCsv.stdout)}`,
        );
        if (spec.json) {
          const emptyJson = await runWithPage(command, empty, { json: true });
          lines.push(`  emptyJson: ${JSON.stringify(emptyJson.stdout)}`);
        }
      }
      throw new Error(lines.join("\n"));
    }
    expect(Object.keys(FIXTURES).filter((r) => !kit.includes(r))).toEqual([]);
  });
});

interface Page {
  rows: unknown[];
  total?: number;
  nextOffset?: number | null;
}

/**
 * Run a kit command with `fetchPage` replaced by a stub returning `page`, plus
 * the route's example envelope. The page size is 2 through the spec's
 * default, so `flags.limit` stays unset unless the caller passes one.
 */
async function runWithPage(
  command: unknown,
  page: Page,
  flags: Partial<ListKitFlags>,
) {
  const spec = getListSpec(command);
  if (!spec) throw new Error("not a kit command");
  const runner = createListRunner({
    ...spec,
    defaultLimit: 2,
    fetchPage: () =>
      Promise.resolve({ ...page, envelope: spec.exampleEnvelope?.(page.rows) }),
  });
  const ctx = createMockContext();
  await runner.call(ctx.context, flags);
  return {
    stdout: ctx.stdout.join(""),
    stderr: ctx.stderr.join(""),
    exitCode: ctx.getExitCode(),
  };
}

/** What `--json` prints for `rows`, as the spec defines it. */
function jsonFor(
  spec: NonNullable<ReturnType<typeof getListSpec>>,
  rows: unknown[],
): string {
  if (!spec.json) return JSON.stringify(rows, null, 2) + "\n";
  const page = { rows, envelope: spec.exampleEnvelope?.(rows) };
  return JSON.stringify(spec.json({ rows, page, flags: {} }), null, 2) + "\n";
}

const NEXT_HINT =
  "More results may be available. Use --offset 2 to see the next page.\n";

/**
 * The checks every kit route has to pass. Hints and `--offset` are only
 * checked in the modes that paginate; the others must print no hint.
 */
function describeKitRoute(route: string, command: unknown, fixture: Fixture) {
  const spec = getListSpec(command)!;
  const example = spec.exampleRow as unknown;
  const modes =
    typeof spec.paginate === "function"
      ? fixture.modes
      : [
          {
            name: "default",
            flags: {},
            paginates: spec.paginate === "offset",
          },
        ];
  const anyMode = modes?.[0]?.flags ?? {};

  describe(route, () => {
    test("function-form pagination lists its modes in the fixture", () => {
      expect(modes).toBeDefined();
    });

    test("json stdout is exact", async () => {
      const out = await runWithPage(
        command,
        { rows: [example], total: 1 },
        { ...anyMode, json: true },
      );
      expect(out.stdout).toBe(fixture.json);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("--format json matches --json", async () => {
      const out = await runWithPage(
        command,
        { rows: [example], total: 1 },
        { ...anyMode, format: "json" },
      );
      expect(out.stdout).toBe(fixture.json);
    });

    test("csv stdout ends with exactly one LF", async () => {
      const out = await runWithPage(
        command,
        { rows: [example], total: 1 },
        { ...anyMode, format: "csv" },
      );
      expect(out.stdout).toBe(fixture.csv);
      expect(out.stdout.endsWith("\n\n")).toBe(false);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("empty csv is the header row and one LF", async () => {
      const out = await runWithPage(
        command,
        { rows: [], total: 0 },
        { ...anyMode, format: "csv" },
      );
      expect(out.stdout).toBe(fixture.emptyCsv);
      expect(out.stderr).toBe("");
      expect(out.exitCode).toBeUndefined();
    });

    test("empty json is [] unless the route's json hook says otherwise", async () => {
      const out = await runWithPage(
        command,
        { rows: [], total: 0 },
        { ...anyMode, json: true },
      );
      expect(out.stdout).toBe(fixture.emptyJson ?? "[]\n");
      expect(out.exitCode).toBeUndefined();
    });

    test("emptyJson is given exactly when the spec has a json hook", () => {
      expect(fixture.emptyJson !== undefined).toBe(spec.json !== undefined);
    });

    test("a json default prints the same with no flag as with --json", async () => {
      if (spec.defaultFormat === undefined) return;
      expect(spec.defaultFormat).toBe("json");
      const page = { rows: [example], total: 1 };
      const plain = await runWithPage(command, page, { ...anyMode });
      const json = await runWithPage(command, page, { ...anyMode, json: true });
      expect(plain).toEqual(json);
      expect(plain.stdout).toBe(fixture.json);
      const empty = await runWithPage(command, { rows: [], total: 0 }, {});
      expect(empty.stdout).toBe(fixture.emptyJson ?? "[]\n");
    });

    for (const mode of modes ?? []) {
      describe(`${mode.name} mode`, () => {
        const full = { rows: [example, example], total: 7 };

        if (mode.paginates) {
          test("a full page hints at the next page on stderr, not stdout", async () => {
            const json = await runWithPage(command, full, {
              ...mode.flags,
              json: true,
            });
            expect(json.stderr).toBe(NEXT_HINT);
            expect(json.stdout).toBe(jsonFor(spec, [example, example]));
            const csv = await runWithPage(command, full, {
              ...mode.flags,
              format: "csv",
            });
            expect(csv.stderr).toBe(NEXT_HINT);
            expect(csv.stdout.endsWith("\n\n")).toBe(false);
            expect(csv.stdout).not.toContain("More results");
            expect(csv.exitCode).toBeUndefined();
          });

          test("a full page hints at the next page in the table", async () => {
            const out = await runWithPage(command, full, mode.flags);
            expect(out.stdout).toContain(
              "Use --offset 2 to see the next page.",
            );
            expect(out.exitCode).toBeUndefined();
          });

          test("past the end prints an empty result and exits 0", async () => {
            const hint =
              "Offset 50 is past the end of the results (7 total).\n";
            const json = await runWithPage(
              command,
              { rows: [], total: 7 },
              { ...mode.flags, json: true, offset: 50 },
            );
            expect(json.stdout).toBe(fixture.emptyJson ?? "[]\n");
            expect(json.stderr).toBe(hint);
            expect(json.exitCode).toBeUndefined();
            const csv = await runWithPage(
              command,
              { rows: [], total: 7 },
              { ...mode.flags, format: "csv", offset: 50 },
            );
            expect(csv.stdout).toBe(fixture.emptyCsv);
            expect(csv.stderr).toBe(hint);
            expect(csv.exitCode).toBeUndefined();
          });

          test("takes --offset", () => {
            expect(flagsOf(command)).toHaveProperty("offset");
          });
        } else {
          test("a full page prints no hint", async () => {
            for (const flags of [
              { ...mode.flags },
              { ...mode.flags, json: true },
              { ...mode.flags, format: "csv" as const },
            ]) {
              const out = await runWithPage(command, full, flags);
              expect(out.stdout).not.toContain("More results");
              expect(out.stderr).not.toContain("More results");
              expect(out.exitCode).toBeUndefined();
            }
          });

          test("an empty page prints no hint", async () => {
            const out = await runWithPage(
              command,
              { rows: [], total: 7 },
              { ...mode.flags, json: true },
            );
            expect(out.stderr).toBe("");
          });

          test("an explicit local --offset is rejected", async () => {
            const out = await runWithPage(
              command,
              { rows: [example], total: 1 },
              { ...mode.flags, json: true, offset: 5 },
            );
            expect(out.exitCode).toBe(1);
            expect(out.stderr).toContain("--offset is not supported");
            expect(out.stdout).toBe("");
          });
        }
      });
    }

    test("declares a sort tiebreaker among its sortable keys", () => {
      const sort = spec.sort;
      if (!sort) return;
      expect(typeof sort.uniqueKey).toBe("string");
      expect(sort.keys).toContain(sort.uniqueKey);
    });

    test("has the format and limit flags, and --offset only when it paginates", () => {
      const flags = flagsOf(command);
      const aliases = (command as { parameters: { aliases: object } })
        .parameters.aliases;
      for (const flag of ["format", "json"]) {
        expect(flags).toHaveProperty(flag);
      }
      expect(Object.keys(flags).includes("offset")).toBe(
        spec.paginate !== "none",
      );
      if (spec.defaultLimit === undefined) {
        // A route that fetches everything has no limit to take.
        expect(flags).not.toHaveProperty("limit");
        expect(aliases).not.toHaveProperty("l");
      } else {
        expect(flags).toHaveProperty("limit");
        expect(aliases).toHaveProperty("l", "limit");
      }
    });
  });
}

function flagsOf(command: unknown): Record<string, unknown> {
  return (command as { parameters: { flags: Record<string, unknown> } })
    .parameters.flags;
}

for (const [route, command] of KIT_ROUTES) {
  const fixture = FIXTURES[route];
  if (fixture) describeKitRoute(route, command, fixture);
}

/**
 * Each kit route's `--limit` as it was before the kit: the upper bound, the
 * page size when the flag is omitted, and whether a fraction is accepted.
 */
const LIMITS: Record<
  string,
  { max: number; default: number; fractional: boolean }
> = {
  "alert list": { max: 1000, default: 100, fractional: true },
  "dashboard list": { max: 100, default: 100, fractional: true },
  "dataset list": { max: 1000, default: 100, fractional: true },
  "inbound-share list": { max: 100, default: 100, fractional: false },
  "ingest-token list": { max: 100, default: 100, fractional: false },
  "metric list": { max: 1000, default: 100, fractional: true },
  "monitor list": { max: 1000, default: 100, fractional: true },
  "monitor mute list": { max: 1000, default: 100, fractional: true },
  "source-dataset list": { max: 100, default: 100, fractional: false },
  "storage-integration list": { max: 100, default: 100, fractional: false },
  "tag list": { max: 100, default: 10, fractional: true },
  "tag-key list": { max: 100, default: 10, fractional: true },
  "tag-value list": { max: 100, default: 25, fractional: true },
};

/** Routes with their own `--limit` parser, which accepts 1 to 100000 whole numbers. */
const APM_ROUTES = ["apm environment list", "apm service list"];
const APM_LIMIT_MESSAGE = "--limit must be an integer between 1 and 100000.";

/** Routes that fetch everything: no `--limit`, no `-l`, no `--offset`. */
const NO_LIMIT_ROUTES = ["data-connection list", "datastream list"];

/** Routes that never took `--offset`. */
const NO_OFFSET = ["tag list", "tag-key list", "tag-value list"];

describe("list flag parsing", () => {
  test("every kit route has its limits pinned", () => {
    const kit = KIT_ROUTES.map(([route]) => route).sort();
    expect(
      [...Object.keys(LIMITS), ...APM_ROUTES, ...NO_LIMIT_ROUTES].sort(),
    ).toEqual(kit);
  });

  for (const [route, command] of KIT_ROUTES) {
    const limits = LIMITS[route];
    if (!limits) continue;

    describe(route, () => {
      /** Parse `argv` with the route's real flags; nothing is fetched. */
      async function accept(argv: string[]) {
        const seen: { query: { limit: number }; flags: ListKitFlags }[] = [];
        const probe = defineListCommand({
          ...getListSpec(command)!,
          experimental: false,
          deps: {},
          fetchPage: (query: { limit: number }, flags: ListKitFlags) => {
            seen.push({ query, flags });
            return Promise.resolve({ rows: [] });
          },
        });
        const ctx = createMockContext();
        await run(buildApplication(probe, { name: "t" }), argv, ctx.context);
        return { seen, stderr: ctx.stderr.join("") };
      }

      test("accepts --json, --format csv and -l", async () => {
        const json = await accept(["--json"]);
        expect(json.seen[0]?.flags.json).toBe(true);
        const csv = await accept(["--format", "csv"]);
        expect(csv.seen[0]?.flags.format).toBe("csv");
        const short = await accept(["-l", "2"]);
        expect(short.seen[0]?.query.limit).toBe(2);
      });

      test("an omitted --limit gives the default page size", async () => {
        const out = await accept([]);
        expect(out.seen).toHaveLength(1);
        expect(out.seen[0]?.query.limit).toBe(limits.default);
        const functionForm =
          typeof getListSpec(command)!.paginate === "function";
        expect(out.seen[0]?.flags.limit).toBe(
          functionForm ? undefined : limits.default,
        );
      });

      test(`--limit 2.5 is ${limits.fractional ? "accepted" : "rejected"}`, async () => {
        const out = await accept(["--limit", "2.5"]);
        expect(out.seen.map((s) => s.query.limit)).toEqual(
          limits.fractional ? [2.5] : [],
        );
      });
    });
  }

  describe("apm lists", () => {
    for (const route of APM_ROUTES) {
      const command = ALL_ROUTES.get(route)!;

      async function accept(argv: string[]) {
        const seen: { limit?: number }[] = [];
        const probe = defineListCommand({
          ...getListSpec(command)!,
          experimental: false,
          deps: {},
          fetchPage: (_query: unknown, flags: ListKitFlags) => {
            seen.push({ limit: flags.limit });
            return Promise.resolve({ rows: [] });
          },
        });
        const ctx = createMockContext();
        await run(buildApplication(probe, { name: "t" }), argv, ctx.context);
        return { seen, stderr: ctx.stderr.join("") };
      }

      test(`${route}: an omitted --limit stays undefined`, async () => {
        expect((await accept([])).seen).toEqual([{ limit: undefined }]);
        expect((await accept(["--limit", "7"])).seen).toEqual([{ limit: 7 }]);
        expect((await accept(["-l", "100000"])).seen).toEqual([
          { limit: 100000 },
        ]);
      });

      test(`${route}: the request carries no limit unless one was given`, async () => {
        const requests: { limit?: number; offset?: number }[] = [];
        const spec = getListSpec(command)!;
        const deps = {
          loadConfig: () => ({}),
          listApmServices: (params: object) => {
            requests.push(params);
            return Promise.resolve(spec.exampleEnvelope?.([]));
          },
          listApmEnvironments: (params: object) => {
            requests.push(params);
            return Promise.resolve(spec.exampleEnvelope?.([]));
          },
        };
        for (const flags of [{}, { limit: 7, offset: 3 }]) {
          await createListRunner(spec).call(
            createMockContext().context,
            flags,
            deps,
          );
        }
        expect(requests[0]?.limit).toBeUndefined();
        expect(requests[0]?.offset).toBeUndefined();
        expect(requests[1]?.limit).toBe(7);
        expect(requests[1]?.offset).toBe(3);
      });
    }
  });

  describe("routes that fetch everything", () => {
    for (const route of NO_LIMIT_ROUTES) {
      test(`${route}: has no --limit, -l or --offset`, () => {
        const command = ALL_ROUTES.get(route)!;
        const flags = flagsOf(command);
        expect(flags).not.toHaveProperty("limit");
        expect(flags).not.toHaveProperty("offset");
        expect(flags).toHaveProperty("format");
        expect(flags).toHaveProperty("json");
        expect(
          (command as { parameters: { aliases: object } }).parameters.aliases,
        ).not.toHaveProperty("l");
      });
    }
  });

  describe("rejected arguments, through the real app", () => {
    const realFetch = globalThis.fetch;
    const previous = process.env.OBSERVE_CLI_EXPERIMENTAL;
    let fetchCalls = 0;

    beforeAll(() => {
      process.env.OBSERVE_CLI_EXPERIMENTAL = "1";
      globalThis.fetch = (() => {
        fetchCalls++;
        throw new Error("no network in parse tests");
      }) as unknown as typeof fetch;
    });

    afterAll(() => {
      globalThis.fetch = realFetch;
      if (previous === undefined) delete process.env.OBSERVE_CLI_EXPERIMENTAL;
      else process.env.OBSERVE_CLI_EXPERIMENTAL = previous;
      expect(fetchCalls).toBe(0);
    });

    async function reject(route: string, extra: string[]) {
      const ctx = createMockContext();
      await run(app, [...route.split(" "), ...extra], ctx.context);
      return {
        stdout: ctx.stdout.join(""),
        stderr: ctx.stderr.join(""),
        exitCode: ctx.getExitCode(),
      };
    }

    for (const [route, command] of KIT_ROUTES) {
      const limits = LIMITS[route];
      if (!limits) continue;
      const message = `Limit must be between 1 and ${limits.max}`;
      const flags = flagsOf(command);

      describe(route, () => {
        const cases: [string, string[], string][] = [
          ["--limit 0", ["--limit", "0"], message],
          [
            `--limit ${limits.max + 1}`,
            ["--limit", String(limits.max + 1)],
            message,
          ],
          [
            "an unknown flag",
            ["--no-such-flag"],
            "No flag registered for --no-such-flag",
          ],
        ];
        if (!limits.fractional) {
          cases.push(["--limit 2.5", ["--limit", "2.5"], message]);
        }
        if ("fields" in flags) {
          cases.push([
            "an invalid --fields value",
            ["--fields", "bogus"],
            'Invalid field: "bogus". Available fields: ',
          ]);
        }
        if (NO_OFFSET.includes(route)) {
          cases.push([
            "--offset",
            ["--offset", "5"],
            "No flag registered for --offset",
          ]);
        }

        for (const [name, argv, expected] of cases) {
          test(`rejects ${name}`, async () => {
            const out = await reject(route, argv);
            expect(out.stderr).toContain(expected);
            expect(out.exitCode ?? 0).not.toBe(0);
            expect(out.stdout).toBe("");
            expect(fetchCalls).toBe(0);
          });
        }
      });
    }

    for (const route of APM_ROUTES) {
      describe(route, () => {
        for (const bad of ["0", "2.5", "100001", "abc"]) {
          test(`rejects --limit ${bad}`, async () => {
            const out = await reject(route, ["--limit", bad]);
            expect(out.stderr).toContain(APM_LIMIT_MESSAGE);
            expect(out.exitCode ?? 0).not.toBe(0);
            expect(out.stdout).toBe("");
            expect(fetchCalls).toBe(0);
          });
        }
      });
    }

    for (const route of NO_LIMIT_ROUTES) {
      describe(route, () => {
        const cases: [string, string[], string][] = [
          ["--limit 2", ["--limit", "2"], "No flag registered for --limit"],
          ["-l 2", ["-l", "2"], "-l"],
          ["--offset 1", ["--offset", "1"], "No flag registered for --offset"],
        ];
        for (const [name, argv, expected] of cases) {
          test(`rejects ${name} as an unknown flag`, async () => {
            const out = await reject(route, argv);
            expect(out.stderr).toContain(expected);
            expect(out.exitCode ?? 0).not.toBe(0);
            expect(out.stdout).toBe("");
            expect(fetchCalls).toBe(0);
          });
        }
      });
    }
  });
});

// The shared checks also have to cope with commands that do not always
// paginate, which no route needs yet.
interface Row {
  id: string;
  name: string;
}

const SYNTHETIC_ROW: Row = { id: "1", name: "one" };

const SYNTHETIC_FIXTURE_BASE = {
  json: JSON.stringify([SYNTHETIC_ROW], null, 2) + "\n",
  csv: "id,name\n1,one\n",
  emptyCsv: "id,name\n",
};

const syntheticSpec: ListCommandSpec<Row, { remote?: boolean }> = {
  docs: { brief: "Synthetic" },
  columns: [
    { key: "id", header: "ID", value: (r) => r.id },
    { key: "name", header: "NAME", value: (r) => r.name },
  ],
  flags: {
    remote: { kind: "boolean", brief: "Remote", optional: true },
  },
  exampleRow: SYNTHETIC_ROW,
  paginate: "offset",
  defaultLimit: 2,
  fetchPage: () => Promise.resolve({ rows: [] }),
};

describeKitRoute(
  "synthetic never paginates",
  defineListCommand({ ...syntheticSpec, paginate: "none" }),
  SYNTHETIC_FIXTURE_BASE,
);

describeKitRoute(
  "synthetic paginates in one mode",
  defineListCommand({
    ...syntheticSpec,
    paginate: (flags) => (flags.remote ? "offset" : "none"),
  }),
  {
    ...SYNTHETIC_FIXTURE_BASE,
    modes: [
      { name: "local", flags: {}, paginates: false },
      {
        name: "remote",
        flags: { remote: true } as Partial<ListKitFlags>,
        paginates: true,
      },
    ],
  },
);

// A route can refuse an explicit --limit in a mode that ignores it. The shared
// checks must not add one of their own to such a mode.
describeKitRoute(
  "synthetic rejects an explicit local --limit",
  defineListCommand({
    ...syntheticSpec,
    paginate: (flags) => (flags.remote ? "offset" : "none"),
    validate: (flags) => {
      if (!flags.remote && flags.limit !== undefined) {
        throw new Error("--limit needs --remote");
      }
    },
  }),
  {
    ...SYNTHETIC_FIXTURE_BASE,
    modes: [
      { name: "local", flags: {}, paginates: false },
      {
        name: "remote",
        flags: { remote: true } as Partial<ListKitFlags>,
        paginates: true,
      },
    ],
  },
);
