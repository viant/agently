package com.viant.agently.android

import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

import com.viant.agentlysdk.DownloadFileOutput
import com.viant.agentlysdk.GeneratedFileEntry
import com.viant.agentlysdk.PendingToolApproval
import com.viant.agentlysdk.QueryOutput
import com.viant.agentlysdk.WorkspaceMetadata
import com.viant.agentlysdk.stream.ConversationStreamSnapshot
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.WindowMetadata
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.async
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlinx.serialization.json.put
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.longOrNull
import java.util.concurrent.atomic.AtomicInteger

class QueryRuntimeTest {

    @Test
    fun `password control is omitted from bridge snapshots and form replies`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val runtime = ForgeRuntime(emptyMap(), scope)
        try {
            val metadata = Json.decodeFromString(WindowMetadata.serializer(), """
                {"view":{"content":{"containers":[{"items":[{"id":"credentials","type":"password","bindingPath":"user.temporaryValue"}]}]}},
                 "dataSource":{"save":{}}}
            """)
            runtime.openWindowInline("users", metadata = metadata, conversationId = "conversation")
            val user = mapOf("username" to "fixture-user", "temporaryValue" to "fixture-value")
            runtime.setWindowFormValues("users", mapOf("user" to user))
            val save = runtime.windowContext("users").context("save")
            save.form.set(user)
            save.input.set(save.input.peek().copy(parameters = mapOf("data" to listOf(user))))

            val published = buildAndroidUIBridgeSnapshot("conversation", runtime).windows.single { it.windowId == "users" }
            val dataSource = published.dataSources.getValue("save").jsonObject
            val input = (dataSource.getValue("input").jsonObject.getValue("data") as JsonArray).single().jsonObject
            val expected = buildJsonObject { put("username", "fixture-user") }
            assertEquals(expected, published.windowForm["user"])
            assertEquals(expected, dataSource["form"])
            assertEquals(expected, input)

            val reply = handleAndroidUIBridgeCommand("ui.window.setFormData", buildJsonObject {
                put("windowId", "users")
                put("values", buildJsonObject { put("accountId", 7) })
            }, runtime)
            assertEquals(expected, reply.getValue("windowForm").jsonObject["user"])
            assertEquals(user, runtime.windowContext("users").peekWindowForm()["user"])
        } finally { scope.cancel() }
    }

    @Test
    fun `bridge registry exposes logical dataset contexts without inventing a physical primary`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val runtime = ForgeRuntime(emptyMap(), scope)
        try {
            runtime.openWindowInline("W", metadata = WindowMetadata(dataSources = mapOf("cube" to DataSourceDef(), "unused" to DataSourceDef())), conversationId = "conversation")
            val window = runtime.windowContext("W")
            window.contextForInstance("reportDocument:summary", "cube").collection.set(listOf(mapOf("grain" to "summary")))
            window.contextForInstance("reportDocument:daily", "cube").collection.set(listOf(mapOf("grain" to "daily")))
            val registry = nativeWindowDataSourceSnapshot(runtime, "W")
            assertEquals(setOf("summary", "daily"), registry.keys)
            assertEquals(JsonPrimitive("cube"), registry.getValue("daily").let { it as JsonObject }["dataSourceRef"])
            window.context("cube").collection.set(listOf(mapOf("grain" to "primary")))
            val snapshot = buildAndroidUIBridgeSnapshot("conversation", runtime).windows.first { it.windowId == "W" }
            assertEquals(setOf("summary", "daily", "cube"), snapshot.dataSources.keys)
            val primary = (snapshot.dataSources.getValue("cube") as JsonObject).getValue("collection") as JsonArray
            assertEquals(JsonPrimitive("primary"), (primary.single() as JsonObject)["grain"])
            assertNull(snapshot.dataSources["unused"])
        } finally { scope.cancel() }
    }

    @Test
    fun `inspection mode rejects report execution before accepted or materialized state`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val runtime = ForgeRuntime(emptyMap(), scope, reportRequestInspectionOnly = true)
        try {
            runtime.openWindowInline("inspection", metadata = WindowMetadata())
            runtime.setWindowFormValues("inspection", mapOf("reportDefinition" to mapOf("documentPatch" to mapOf("blocks" to listOf(mapOf("id" to "one"))))))
            val identity = com.viant.forgeandroid.runtime.ReportPreparationIdentity("inspection", "", com.viant.forgeandroid.runtime.reportPreparationFormRevision(runtime.windowContext("inspection").peekWindowForm(), runtime.metadataSignal("inspection").peek()), "ready-state")
            runtime.publishPreparedReportRequest(com.viant.forgeandroid.runtime.PreparedReportRequest(identity, "ready", "cube"))
            val params = buildJsonObject { put("windowId", JsonPrimitive("inspection")) }
            val current = handleAndroidUIBridgeCommand("ui.report.getCurrent", params, runtime)
            assertEquals(false, (current["canRun"] as? JsonPrimitive)?.booleanOrNull)
            val failure = runCatching { handleAndroidUIBridgeCommand("ui.report.run", params, runtime) }.exceptionOrNull()
            assertTrue(failure?.message?.contains("inspection") == true)
            val form = runtime.windowContext("inspection").peekWindowForm()
            assertNull(form["reportRunRequest"])
            assertNull(form["reportMaterialization"])
        } finally { scope.cancel() }
    }

    @Test
    fun `ui report commands use exact native materialization identity`() = runBlocking {
        val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
        val runtime = ForgeRuntime(endpoints = emptyMap(), scope = scope)
        try {
            runtime.openWindow(
                windowKey = "reportBuilder",
                title = "Report",
                windowIdOverride = "report-window-1",
                conversationId = "conversation",
                parameters = mapOf(
                    "reportDefinition" to mapOf(
                        "id" to "delivery_report",
                        "documentPatch" to mapOf(
                            "title" to "Delivery report",
                            "blocks" to listOf(mapOf(
                                "id" to "spend",
                                "kind" to "kpiBlock",
                                "datasetRef" to "summary"
                            ))
                        )
                    )
                )
            )
            runtime.setWindowFormValues(
                "report-window-1",
                mapOf(
                    "reportDefinition" to mapOf(
                        "id" to "delivery_report",
                        "documentPatch" to mapOf(
                            "title" to "Delivery report",
                            "blocks" to listOf(mapOf(
                                "id" to "spend",
                                "kind" to "kpiBlock",
                                "datasetRef" to "summary"
                            ))
                        )
                    )
                ),
                replace = false
            )
            val identity = com.viant.forgeandroid.runtime.ReportPreparationIdentity("report-window-1", "", com.viant.forgeandroid.runtime.reportPreparationFormRevision(runtime.windowContext("report-window-1").peekWindowForm(), runtime.metadataSignal("report-window-1").peek()), "test-state")
            val prepared = com.viant.forgeandroid.runtime.PreparedReportRequest(identity, "ready", "cube")
            runtime.publishPreparedReportRequest(prepared)
            val document = buildJsonObject { put("blocks", JsonArray(listOf(buildJsonObject { put("id", "spend"); put("kind", "kpiBlock"); put("datasetRef", "summary") }))) }
            val source = com.viant.forgeandroid.runtime.ReportBuilderPublishedDataSourceDef(id = "summary", dataSourceRef = "cube", request = JsonObject(emptyMap()))
            val admittedPrepared = prepared.copy(publishedSources = listOf(source))
            runtime.publishPreparedReportRequest(admittedPrepared)
            runtime.nativeReportLifecycle.publish(com.viant.forgeandroid.runtime.NativeReportAdmission(admittedPrepared, "conversation", "builder-state", document,
                listOf(com.viant.forgeandroid.runtime.NativeReportDatasetAdmission("summary", "cube", JsonObject(emptyMap())))))
            runtime.nativeReportLifecycle.register(object : com.viant.forgeandroid.runtime.NativeReportLifecycleHandler {
                override suspend fun begin(admission: com.viant.forgeandroid.runtime.NativeReportAdmission, uiRunRequestId: String, origin: String) = com.viant.forgeandroid.runtime.NativeReportRunHandle("durable-run-1", 1, uiRunRequestId, admission)
                override suspend fun complete(handle: com.viant.forgeandroid.runtime.NativeReportRunHandle, rows: JsonObject, current: () -> Boolean) = com.viant.forgeandroid.runtime.NativeReportCompletedRun(handle.reportRunId, 2)
                override suspend fun fail(handle: com.viant.forgeandroid.runtime.NativeReportRunHandle, code: String, text: String) = Unit
            })
            val current = handleAndroidUIBridgeCommand(
                "ui.report.getCurrent",
                buildJsonObject { put("windowId", JsonPrimitive("report-window-1")) },
                runtime
            )
            assertEquals(true, (current["ok"] as? JsonPrimitive)?.booleanOrNull)
            assertEquals(true, (current["canRun"] as? JsonPrimitive)?.booleanOrNull)

            val accepted = handleAndroidUIBridgeCommand(
                "ui.report.run",
                buildJsonObject { put("windowId", JsonPrimitive("report-window-1")) },
                runtime
            )
            var requestId = ""
            repeat(100) {
                requestId = ((runtime.windowContext("report-window-1").peekWindowForm()["reportRunRequest"] as? Map<*, *>)
                    ?.get("id") as? String).orEmpty()
                if (requestId.isNotEmpty()) return@repeat
                delay(10)
            }
            assertTrue(requestId.isNotEmpty())
            val rows=buildJsonObject { put("summary",JsonArray(listOf(buildJsonObject { put("value",1) }))) }
            val handle=runtime.nativeReportLifecycle.handle(requestId)!!
            runtime.nativeReportLifecycle.complete(handle,rows) { runtime.reportPreparationIsCurrent(it) }
            runtime.setWindowFormValues(
                "report-window-1",
                mapOf(
                    "reportMaterialization" to mapOf(
                        "id" to requestId,
                        "requestId" to requestId,
                        "reportRunId" to "durable-run-1",
                        "status" to "completed",
                        "materialized" to true,
                        "datasetRefs" to listOf("summary"),
                        "rowCounts" to mapOf("summary" to 1)
                    ),
                    "reportStaticDatasets" to com.viant.forgeandroid.runtime.JsonUtil.elementToAny(runtime.nativeReportLifecycle.completedDatasets(requestId)!!)
                ),
                replace = false,
                bumpPrefillRevision = false
            )
            assertEquals(true, (accepted["accepted"] as? JsonPrimitive)?.booleanOrNull)
            assertEquals(false, (accepted["materialized"] as? JsonPrimitive)?.booleanOrNull)
            assertEquals(requestId, (accepted["materializationId"] as? JsonPrimitive)?.contentOrNull)
            val completed = handleAndroidUIBridgeCommand(
                "ui.report.getCurrent",
                buildJsonObject { put("windowId", JsonPrimitive("report-window-1")) },
                runtime
            )
            assertEquals(true, (completed["hasCompletedRun"] as? JsonPrimitive)?.booleanOrNull)
            assertEquals(true,completed["materialized"]?.jsonPrimitive?.booleanOrNull)
            val original=runtime.nativeReportLifecycle.completedDatasets(requestId)!!
            val changed=JsonArray(original.map { JsonObject(it.jsonObject+mapOf("rows" to JsonArray(listOf(buildJsonObject { put("value",999) })))) })
            runtime.setWindowFormValues("report-window-1",mapOf("reportStaticDatasets" to com.viant.forgeandroid.runtime.JsonUtil.elementToAny(changed)),bumpPrefillRevision=false)
            val rejected=handleAndroidUIBridgeCommand("ui.report.getCurrent",buildJsonObject { put("windowId","report-window-1") },runtime)
            assertEquals(true,rejected["hasCompletedRun"]?.jsonPrimitive?.booleanOrNull)
            assertEquals(false,rejected["materialized"]?.jsonPrimitive?.booleanOrNull)
            assertEquals(JsonPrimitive("failed"),rejected.getValue("materialization").jsonObject["status"])
            assertEquals("durable-run-1",runtime.nativeReportLifecycle.completed(requestId)!!.reportRunId)
        } finally {
            scope.cancel()
        }
    }

    @Test
    fun `app session client bounds network waits`() {
        val client = appSessionHttpClient()
        val longRunningClient = appLongRunningHttpClient()
        val streamClient = appStreamHttpClient()

        assertEquals(10_000, client.connectTimeoutMillis)
        assertEquals(30_000, client.readTimeoutMillis)
        assertEquals(45_000, client.callTimeoutMillis)

        assertEquals(10_000, longRunningClient.connectTimeoutMillis)
        assertEquals(0, longRunningClient.readTimeoutMillis)
        assertEquals(0, longRunningClient.callTimeoutMillis)

        assertEquals(10_000, streamClient.connectTimeoutMillis)
        assertEquals(0, streamClient.readTimeoutMillis)
        assertEquals(0, streamClient.callTimeoutMillis)
    }

    @Test
    fun `post query bind keeps existing same conversation stream`() {
        assertTrue(
            shouldKeepConversationStream(
                activeConversationId = "conv-1",
                targetConversationId = "conv-1",
                replaceTranscript = false,
                hasStreamJob = true
            )
        )
        assertEquals(
            false,
            shouldKeepConversationStream(
                activeConversationId = "conv-1",
                targetConversationId = "conv-1",
                replaceTranscript = true,
                hasStreamJob = true
            )
        )
        assertEquals(
            false,
            shouldKeepConversationStream(
                activeConversationId = "conv-1",
                targetConversationId = "conv-2",
                replaceTranscript = false,
                hasStreamJob = true
            )
        )
    }

    @Test
    fun `post query bind preserves same conversation stream snapshot`() {
        val snapshot = ConversationStreamSnapshot(
            conversationId = "conv-1",
            activeTurnId = "turn-1",
            feeds = emptyList(),
            pendingElicitation = null,
            bufferedMessages = emptyList(),
            liveExecutionGroupsById = emptyMap()
        )

        assertTrue(
            shouldPreserveConversationStreamSnapshot(
                targetConversationId = "conv-1",
                replaceTranscript = false,
                streamSnapshot = snapshot
            )
        )
        assertEquals(
            false,
            shouldPreserveConversationStreamSnapshot(
                targetConversationId = "conv-1",
                replaceTranscript = true,
                streamSnapshot = snapshot
            )
        )
        assertEquals(
            false,
            shouldPreserveConversationStreamSnapshot(
                targetConversationId = "conv-2",
                replaceTranscript = false,
                streamSnapshot = snapshot
            )
        )
    }

    @Test
    fun `ui bridge window open returns without waiting for forge metadata`() {
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val runtime = ForgeRuntime(endpoints = emptyMap(), scope = scope)
            val metadata = CompletableDeferred<WindowMetadata?>()
            runtime.registerWindowMetadataLoader {
                metadata.await()
            }

            try {
                val response = withTimeout(1_000) {
                    handleAndroidUIBridgeCommand(
                        method = "ui.window.open",
                        params = buildJsonObject {
                            put("windowKey", JsonPrimitive("record-detail"))
                            put("windowTitle", JsonPrimitive("Record Detail"))
                            put("windowId", JsonPrimitive("record-detail-1"))
                            put(
                                "parameters",
                                buildJsonObject {
                                    put("recordId", JsonPrimitive(42L))
                                }
                            )
                            put(
                                "options",
                                buildJsonObject {
                                    put("conversationId", JsonPrimitive("conv-1"))
                                    put("presentation", JsonPrimitive("hosted"))
                                    put("region", JsonPrimitive("workspace"))
                                    put("parentKey", JsonPrimitive("parent-window"))
                                    put("workspaceSharePct", JsonPrimitive(45))
                                    put("workspaceMinHeight", JsonPrimitive(320))
                                }
                            )
                        },
                        forgeRuntime = runtime
                    )
                }

                assertEquals(true, (response["ok"] as? JsonPrimitive)?.booleanOrNull)
                assertEquals("record-detail-1", (response["selectedWindowId"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("record-detail-1", (response["windowId"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("record-detail", (response["windowKey"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("Record Detail", (response["windowTitle"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("conv-1", (response["conversationId"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("hosted", (response["presentation"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("workspace", (response["region"] as? JsonPrimitive)?.contentOrNull)
                assertEquals("parent-window", (response["parentKey"] as? JsonPrimitive)?.contentOrNull)
                val parameters = response["parameters"] as JsonObject
                assertEquals(42L, (parameters["recordId"] as? JsonPrimitive)?.longOrNull)
                assertNull(runtime.metadataSignal("record-detail-1").peek())
                metadata.complete(WindowMetadata())
                withTimeout(1_000) {
                    runtime.metadataSignal("record-detail-1").flow.first { it != null }
                }
            } finally {
                if (!metadata.isCompleted) {
                    metadata.complete(null)
                }
                scope.cancel()
            }
        }
    }

    @Test
    fun `ui bridge data fetch waits for metadata and uses mounted sources only`() {
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val runtime = ForgeRuntime(endpoints = emptyMap(), scope = scope)
            val metadata = CompletableDeferred<WindowMetadata?>()
            val fetched = CompletableDeferred<ForgeRuntime.DataSourceFetchRequest>()
            val fetchAttempts = AtomicInteger(0)
            runtime.registerWindowMetadataLoader {
                metadata.await()
            }
            runtime.registerDataSourceLoader { request ->
                fetchAttempts.incrementAndGet()
                fetched.complete(request)
                ForgeRuntime.DataSourceFetchResult()
            }

            try {
                handleAndroidUIBridgeCommand(
                    method = "ui.window.open",
                    params = buildJsonObject {
                        put("windowKey", JsonPrimitive("record-detail"))
                        put("windowTitle", JsonPrimitive("Record Detail"))
                        put("windowId", JsonPrimitive("record-detail-2"))
                    },
                    forgeRuntime = runtime
                )

                val pendingResponse = async {
                    handleAndroidUIBridgeCommand(
                        method = "ui.data.fetch",
                        params = buildJsonObject { put("windowId", JsonPrimitive("record-detail-2")) },
                        forgeRuntime = runtime
                    )
                }
                delay(100)
                assertEquals(0, fetchAttempts.get())
                runtime.registerVisibleWindowDependency("record-detail-2", "detail")
                metadata.complete(
                    WindowMetadata(
                        dataSources = mapOf("detail" to DataSourceDef())
                    )
                )
                val response = withTimeout(2_000) { pendingResponse.await() }
                assertEquals(true, (response["ok"] as? JsonPrimitive)?.booleanOrNull)
                val request = withTimeout(1_000) {
                    fetched.await()
                }
                assertEquals("record-detail-2", request.windowId)
                assertEquals("detail", request.dataSourceRef)
            } finally {
                if (!metadata.isCompleted) {
                    metadata.complete(null)
                }
                scope.cancel()
            }
        }
    }

    @Test
    fun `ui bridge set form data patches generic window form`() {
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val runtime = ForgeRuntime(endpoints = emptyMap(), scope = scope)

            try {
                handleAndroidUIBridgeCommand(
                    method = "ui.window.open",
                    params = buildJsonObject {
                        put("windowKey", JsonPrimitive("report-builder"))
                        put("windowTitle", JsonPrimitive("Report Builder"))
                        put("windowId", JsonPrimitive("report-builder-1"))
                        put(
                            "parameters",
                            buildJsonObject {
                                put("reportBuilderRef", JsonPrimitive("forecastingCubeBuilder"))
                                put(
                                    "prefill",
                                    buildJsonObject {
                                        put("accountId", JsonPrimitive(7))
                                    }
                                )
                            }
                        )
                    },
                    forgeRuntime = runtime
                )
                runtime.setWindowFormValues(
                    "report-builder-1",
                    mapOf(
                        "prefill" to mapOf(
                            "accountId" to 7
                        )
                    ),
                    replace = true
                )

                val response = handleAndroidUIBridgeCommand(
                    method = "ui.window.setFormData",
                    params = buildJsonObject {
                        put("windowId", JsonPrimitive("report-builder-1"))
                        put("replace", JsonPrimitive(true))
                        put(
                            "values",
                            buildJsonObject {
                                put(
                                    "prefill",
                                    buildJsonObject {
                                        put("segmentId", JsonPrimitive(9))
                                    }
                                )
                            }
                        )
                    },
                    forgeRuntime = runtime
                )

                assertEquals(true, (response["ok"] as? JsonPrimitive)?.booleanOrNull)
                val responseWindowForm = response["windowForm"] as JsonObject
                assertEquals("forecastingCubeBuilder", (responseWindowForm["reportBuilderRef"] as? JsonPrimitive)?.contentOrNull)
                val responsePrefill = responseWindowForm["prefill"] as JsonObject
                assertEquals(7L, (responsePrefill["accountId"] as? JsonPrimitive)?.longOrNull)
                assertEquals(9L, (responsePrefill["segmentId"] as? JsonPrimitive)?.longOrNull)
                val runtimeForm = runtime.windowContext("report-builder-1").peekWindowForm()
                assertEquals("forecastingCubeBuilder", runtimeForm["reportBuilderRef"])
                val runtimePrefill = runtimeForm["prefill"] as Map<*, *>
                assertEquals(7L, runtimePrefill["accountId"])
                assertEquals(9L, runtimePrefill["segmentId"])
            } finally {
                scope.cancel()
            }
        }
    }

    @Test
    fun `ui bridge set form data preserves forecasting prefill contract`() {
        runBlocking {
            val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
            val runtime = ForgeRuntime(endpoints = emptyMap(), scope = scope)

            try {
                handleAndroidUIBridgeCommand(
                    method = "ui.window.open",
                    params = buildJsonObject {
                        put("windowKey", JsonPrimitive("reportBuilder"))
                        put("windowTitle", JsonPrimitive("Forecasting"))
                        put("windowId", JsonPrimitive("forecastingCubeBuilder__conv-1"))
                        put(
                            "options",
                            buildJsonObject {
                                put("conversationId", JsonPrimitive("conv-1"))
                                put("presentation", JsonPrimitive("hosted"))
                                put("region", JsonPrimitive("chat.top"))
                            }
                        )
                        put(
                            "parameters",
                            buildJsonObject {
                                put("reportBuilderRef", JsonPrimitive("forecastingCubeBuilder"))
                            }
                        )
                    },
                    forgeRuntime = runtime
                )

                val response = handleAndroidUIBridgeCommand(
                    method = "ui.window.setFormData",
                    params = buildJsonObject {
                        put("windowId", JsonPrimitive("forecastingCubeBuilder__conv-1"))
                        put(
                            "values",
                            buildJsonObject {
                                put(
                                    "prefill",
                                    buildJsonObject {
                                        put("includeCountry", JsonArray(listOf(JsonPrimitive("US"))))
                                        put("includeDealsPmp", JsonArray(listOf(JsonPrimitive(90473), JsonPrimitive(90476))))
                                        put("includePostalCodeList", JsonArray(listOf(JsonPrimitive(70731))))
                                        put(
                                            "scope",
                                            buildJsonObject {
                                                put("adOrderIds", JsonArray(listOf(JsonPrimitive(2664518))))
                                                put("audienceIds", JsonArray(listOf(JsonPrimitive(7288336))))
                                                put("targetKey", JsonPrimitive("audience:7288336"))
                                            }
                                        )
                                    }
                                )
                            }
                        )
                    },
                    forgeRuntime = runtime
                )

                assertEquals(true, (response["ok"] as? JsonPrimitive)?.booleanOrNull)
                val runtimeForm = runtime.windowContext("forecastingCubeBuilder__conv-1").peekWindowForm()
                assertEquals("forecastingCubeBuilder", runtimeForm["reportBuilderRef"])
                val runtimePrefill = runtimeForm["prefill"] as Map<*, *>
                assertEquals(listOf("US"), runtimePrefill["includeCountry"])
                assertEquals(listOf(90473L, 90476L), runtimePrefill["includeDealsPmp"])
                assertEquals(listOf(70731L), runtimePrefill["includePostalCodeList"])
                val runtimeScope = runtimePrefill["scope"] as Map<*, *>
                assertEquals(listOf(2664518L), runtimeScope["adOrderIds"])
                assertEquals(listOf(7288336L), runtimeScope["audienceIds"])
                assertEquals("audience:7288336", runtimeScope["targetKey"])

                val responseWindowForm = response["windowForm"] as JsonObject
                val responsePrefill = responseWindowForm["prefill"] as JsonObject
                assertEquals("US", ((responsePrefill["includeCountry"] as JsonArray).first() as JsonPrimitive).contentOrNull)
                assertEquals(90473L, ((responsePrefill["includeDealsPmp"] as JsonArray).first() as JsonPrimitive).longOrNull)
                assertEquals(70731L, ((responsePrefill["includePostalCodeList"] as JsonArray).first() as JsonPrimitive).longOrNull)
            } finally {
                scope.cancel()
            }
        }
    }

    @Test
    fun `resolveEffectivePrompt uses attachment fallback when prompt is blank`() {
        val prompt = resolveEffectivePrompt(
            prompt = "   ",
            attachments = listOf(
                ComposerAttachmentDraft(
                    name = "screen.png",
                    mimeType = "image/png",
                    bytes = ByteArray(8),
                    source = "Photo"
                )
            )
        )

        assertEquals("Please analyze the attached file(s).", prompt)
    }

    @Test
    fun `buildPendingUserChatEntry marks transcript entry as sending`() {
        val entry = buildPendingUserChatEntry(
            entryId = "user-1",
            prompt = "Review this image",
            attachments = emptyList(),
            timestampMs = 1_700_000_000_000
        )

        assertEquals("user", entry.role)
        assertEquals("sending", entry.deliveryState)
        assertTrue(entry.markdown.contains("Review this image"))
    }

    @Test
    fun `prepareQuerySubmission builds pending entry with resolved prompt`() {
        val prepared = prepareQuerySubmission(
            draft = ComposerDraftState(
                prompt = "   ",
                attachments = listOf(
                    ComposerAttachmentDraft(
                        name = "screen.png",
                        mimeType = "image/png",
                        bytes = ByteArray(4),
                        source = "Photo"
                    )
                )
            ),
            timestampMs = 1234L
        )

        assertEquals("Please analyze the attached file(s).", prepared.effectivePrompt)
        assertEquals("user-1234", prepared.entryId)
        assertEquals("sending", prepared.pendingEntry.deliveryState)
        assertTrue(prepared.pendingEntry.markdown.contains("Please analyze the attached file(s)."))
    }

    @Test
    fun `clearComposerDraft returns empty prompt and attachments`() {
        val cleared = clearComposerDraft()

        assertEquals("", cleared.prompt)
        assertTrue(cleared.attachments.isEmpty())
    }

    @Test
    fun `shouldRestoreComposerDraft only restores when composer is still empty`() {
        assertTrue(shouldRestoreComposerDraft("", emptyList()))
        assertEquals(false, shouldRestoreComposerDraft("typed", emptyList()))
        assertEquals(
            false,
            shouldRestoreComposerDraft(
                "",
                listOf(
                    ComposerAttachmentDraft(
                        name = "note.txt",
                        mimeType = "text/plain",
                        bytes = byteArrayOf(1),
                        source = "File"
                    )
                )
            )
        )
    }

    @Test
    fun `buildArtifactPreview keeps text for previewable files`() {
        val preview = buildArtifactPreview(
            file = GeneratedFileEntry(
                id = "artifact-1",
                filename = "report.md",
                mimeType = "text/markdown"
            ),
            downloaded = DownloadFileOutput(
                name = "report.md",
                contentType = "text/markdown",
                data = "# Report".toByteArray()
            )
        )

        assertEquals("report.md", preview.name)
        assertEquals("# Report", preview.text)
    }

    @Test
    fun `buildArtifactPreview leaves binary files without inline text`() {
        val preview = buildArtifactPreview(
            file = GeneratedFileEntry(
                id = "artifact-2",
                filename = "image.png",
                mimeType = "image/png"
            ),
            downloaded = DownloadFileOutput(
                name = "image.png",
                contentType = "image/png",
                data = byteArrayOf(1, 2, 3)
            )
        )

        assertNull(preview.text)
        assertEquals(3, preview.sizeBytes)
    }

    @Test
    fun `buildQuerySuccessState prefers query output conversation id and trims approval edits`() {
        val state = buildQuerySuccessState(
            execution = QueryExecutionResult(
                metadata = WorkspaceMetadata(workspaceRoot = "/workspace"),
                conversationId = "conversation-created",
                queryOutput = QueryOutput(
                    conversationId = "conversation-result",
                    content = "final reply",
                    messageId = "message-1"
                ),
                generatedFiles = listOf(GeneratedFileEntry(id = "artifact-1")),
                pendingApprovals = listOf(
                    PendingToolApproval(
                        id = "approval-1",
                        toolName = "system/test",
                        title = "Approve",
                        status = "pending"
                    )
                )
            ),
            approvalEdits = mapOf(
                "approval-1" to mapOf("enabled" to JsonPrimitive(true)),
                "approval-stale" to mapOf("enabled" to JsonPrimitive(false))
            )
        )

        assertEquals("/workspace", state.metadata.workspaceRoot)
        assertEquals("conversation-result", state.activeConversationId)
        assertEquals("final reply", state.streamedMarkdown)
        assertEquals(listOf("approval-1"), state.approvalEdits.keys.toList())
        assertEquals(listOf("artifact-1"), state.generatedFiles.map { it.id })
    }
}
