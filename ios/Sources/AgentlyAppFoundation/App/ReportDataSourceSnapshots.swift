import Foundation
import ForgeIOSRuntime

/// Exposes only the exact completed datasets visible in this report, under their
/// logical IDs. Several datasets can share one physical transport.
func completedReportDataSourceSnapshots(_ cache: NativeReportCompletedDatasets?, sensitiveFields: Set<String> = []) -> [String: BridgeJSONValue] {
    guard let cache else { return [:] }
    var snapshots: [String: BridgeJSONValue] = [:]
    for raw in cache.datasets {
        guard let dataset = raw.objectValue, let id = dataset["id"]?.stringValue,
              let physicalRef = dataset["dataSourceRef"]?.stringValue, let request = dataset["request"]?.objectValue,
              case .array(let rows) = dataset["rows"] else { return [:] }
        snapshots[id] = .object([
            "dataSourceRef": .string(physicalRef),
            "input": .object(["parameters": withoutSensitiveBridgeFields(.object(request.mapValues(\.appValue)), fields: sensitiveFields)]),
            "filter": withoutSensitiveBridgeFields(.object((request["filters"]?.objectValue ?? [:]).mapValues(\.appValue)), fields: sensitiveFields),
            "control": .object(["loading": .bool(false), "resolved": .bool(true)]),
            "form": .object([:]), "selection": .array([]),
            "collection": withoutSensitiveBridgeFields(.array(rows.map(\.appValue)), fields: sensitiveFields),
            "metrics": .object(["rowCount": .number(Double(rows.count))])
        ])
    }
    return snapshots
}

func registeredReportDataSourceSnapshots(
    runtime: ForgeRuntime, windowID: String, physicalRefs: [String], admission: NativeReportAdmission?,
    sensitiveFields: Set<String> = []
) async -> [String: BridgeJSONValue] {
    func encoded(_ snapshot: RegisteredDataSourceSnapshot, physicalRef: String) -> BridgeJSONValue {
        func redact(_ value: BridgeJSONValue) -> BridgeJSONValue {
            withoutSensitiveBridgeFields(value, fields: sensitiveFields)
        }
        let input = snapshot.input
        let filter = redact(.object(input.filter.mapValues(\.appValue)))
        var inputValue: [String: BridgeJSONValue] = ["parameters": redact(.object(input.parameters.mapValues(\.appValue))), "filter": filter, "fetch": .bool(input.fetch), "refresh": .bool(input.refresh)]
        if let page = input.page { inputValue["page"] = .number(Double(page)) }
        let control: [String: BridgeJSONValue] = ["loading": .bool(snapshot.control.loading), "inactive": .bool(snapshot.control.inactive), "error": snapshot.control.error.map(BridgeJSONValue.string) ?? .null, "warnings": .array(snapshot.control.warnings.map(BridgeJSONValue.string)), "resolved": .bool(snapshot.collection != nil)]
        return .object([
            "dataSourceRef": .string(physicalRef), "input": .object(inputValue),
            "filter": filter, "control": .object(control),
            "form": redact(.object(snapshot.form.mapValues(\.appValue))),
            "selection": .object(["selected": snapshot.selection.selected.map { redact(.object($0.mapValues(\.appValue))) } ?? .null, "selection": redact(.array(snapshot.selection.selection.map { .object($0.mapValues(\.appValue)) })), "rowIndex": .number(Double(snapshot.selection.rowIndex))]),
            "collection": snapshot.collection.map { redact(.array($0.map { .object($0.mapValues(\.appValue)) })) } ?? .null,
            "metrics": redact(.object(snapshot.metrics.mapValues(\.appValue)))
        ])
    }
    var result: [String: BridgeJSONValue] = [:]
    for ref in Set(physicalRefs).sorted() {
        if let snapshot = await runtime.registeredDataSourceSnapshot(windowID: windowID, dataSourceRef: ref) {
            result[ref] = encoded(snapshot, physicalRef: ref)
        }
    }
    if let admission {
        for dataset in admission.datasets where result[dataset.id] == nil && !physicalRefs.contains(dataset.id) {
            guard let snapshot = await runtime.registeredDataSourceSnapshot(windowID: windowID, dataSourceRef: "reportDocument:\(dataset.id)"), snapshot.input.parameters == dataset.request else { continue }
            result[dataset.id] = encoded(snapshot, physicalRef: dataset.dataSourceRef)
        }
    }
    return result
}
