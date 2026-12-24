import {
  type ReferenceTablesLoad,
  type ReferenceTablesLoadError,
  ReferenceTablesLoadStatus,
} from "../generated";

type LoadFields = Omit<ReferenceTablesLoad, "status" | "error">;

/**
 * A reference-table load, with `error` set exactly when it failed. `Succeeded`
 * and `Failed` are final: the load never changes again.
 */
export type ReferenceTableLoad =
  | (LoadFields & {
      status:
        | ReferenceTablesLoadStatus.Pending
        | ReferenceTablesLoadStatus.Running
        | ReferenceTablesLoadStatus.Succeeded;
      error: null;
    })
  | (LoadFields & {
      status: ReferenceTablesLoadStatus.Failed;
      error: ReferenceTablesLoadError;
    });

export function isFinal(load: ReferenceTableLoad): boolean {
  return (
    load.status === ReferenceTablesLoadStatus.Succeeded ||
    load.status === ReferenceTablesLoadStatus.Failed
  );
}

/**
 * Parse a load the API returned. The generated type has `error` non-null and
 * `status` open to any value the server sends; a status this CLI does not
 * know is an error, so `--wait` never polls a load it cannot tell is final.
 */
export function parseLoad(load: ReferenceTablesLoad): ReferenceTableLoad {
  const error = load.error as ReferenceTablesLoadError | null;
  switch (load.status) {
    case ReferenceTablesLoadStatus.Pending:
    case ReferenceTablesLoadStatus.Running:
    case ReferenceTablesLoadStatus.Succeeded:
      return { ...load, status: load.status, error: null };
    case ReferenceTablesLoadStatus.Failed:
      return {
        ...load,
        status: load.status,
        error: error ?? { type: "unknown", message: "no error was reported" },
      };
    default:
      throw new Error(
        `Load ${load.id} has a status this CLI does not know: ${JSON.stringify(load.status)}. Upgrade the CLI with 'observe cli upgrade'.`,
      );
  }
}
