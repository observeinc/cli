import { defineRoutes } from "../../lib/stricli-wrappers";
import { servicesCommand } from "./services";
import { environmentsCommand } from "./environments";
import { invocationGraphCommand } from "./invocation-graph";
import { serviceAlertCommand } from "./service-alert";
import { serviceHealthCommand } from "./service-health";
import { serviceMonitorCommand } from "./service-monitor";
import { traceLevelGraphCommand } from "./trace-level-graph";

const serviceRoutes = defineRoutes({
  routes: {
    list: servicesCommand,
  },
  docs: {
    brief: "Explore APM services",
  },
});

const environmentRoutes = defineRoutes({
  routes: {
    list: environmentsCommand,
  },
  docs: {
    brief: "Explore APM environments",
  },
});

const serviceHealthRoutes = defineRoutes({
  routes: {
    list: serviceHealthCommand,
  },
  docs: {
    brief: "Explore APM service health",
  },
});

const serviceAlertRoutes = defineRoutes({
  routes: {
    list: serviceAlertCommand,
  },
  docs: {
    brief: "Explore the alerts on an APM service",
  },
});

const serviceMonitorRoutes = defineRoutes({
  routes: {
    list: serviceMonitorCommand,
  },
  docs: {
    brief: "Explore the monitors bound to an APM service",
  },
});

export const apmRoutes = defineRoutes({
  routes: {
    service: serviceRoutes,
    environment: environmentRoutes,
    "service-health": serviceHealthRoutes,
    "service-alert": serviceAlertRoutes,
    "service-monitor": serviceMonitorRoutes,
    "invocation-graph": invocationGraphCommand,
    "trace-level-graph": traceLevelGraphCommand,
  },
  docs: {
    brief: "Explore APM services, environments, and dependencies",
    fullDescription: [
      "Read-only access to Application Performance Monitoring data.",
      "",
      "Commands:",
      "  service list          List services with RED metrics (rate, errors/s, p95)",
      "  environment list      List deployment environments and their service namespaces",
      "  invocation-graph      Get the service-to-service dependency graph",
    ].join("\n"),
  },
});
