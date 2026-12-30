package com.viant.agently.android

import com.viant.agentlysdk.AgentlyClient
import com.viant.agentlysdk.EndpointConfig
import com.viant.forgeandroid.runtime.DataSourceDef
import com.viant.forgeandroid.runtime.ForgeRuntime
import com.viant.forgeandroid.runtime.InputState
import com.viant.forgeandroid.runtime.PagingDef
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import com.viant.forgeandroid.runtime.ServiceDef
import kotlinx.coroutines.runBlocking
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.MockWebServer
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ForgeAgentlyDataSourceLoaderTest {
    private lateinit var server: MockWebServer

    @Before
    fun setUp() {
        server = MockWebServer()
        server.start()
    }

    @After
    fun tearDown() {
        server.shutdown()
    }

    @Test
    fun `loader preserves resolved paging and forwards only requested cache hints`() = runBlocking {
        val client = AgentlyClient(endpoints = mapOf("appAPI" to
            EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/'))))
        val loader = makeForgeAgentlyDataSourceLoader(client)
        for ((page, offset, bypass) in listOf(Triple(3, 50, false), Triple(1, 0, true))) {
            server.enqueue(MockResponse().setHeader("Content-Type", "application/json").setBody("""{"rows":[]}"""))
            val result = loader(ForgeRuntime.DataSourceFetchRequest(
                windowId = "library", dataSourceRef = "entries",
                dataSource = DataSourceDef(
                    service = ServiceDef(endpoint = "agentlyAPI", uri = "/v1/api/datasources/entries/fetch", method = "POST"),
                    paging = PagingDef(size = 25, enabled = true, parameters = mapOf("page" to "skip", "size" to "take"))),
                input = InputState(filter = mapOf("query" to "sample"), page = page, fetch = true),
                resolvedInputs = mapOf("skip" to offset, "take" to 25), bypassCache = bypass))
            assertTrue(result?.dataInfo?.isEmpty() == true)
            val body = Json.parseToJsonElement(server.takeRequest().body.readUtf8()).jsonObject
            assertEquals(Json.parseToJsonElement("""{"skip":$offset,"take":25,"query":"sample"}"""), body["inputs"])
            assertEquals(if (bypass) Json.parseToJsonElement("""{"bypassCache":true}""") else null, body["cache"])
        }
        assertEquals(2, server.requestCount)
    }

    @Test
    fun `loader maps forge metrics from datasource metrics field`() = runBlocking {
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody(
                    """
                    {
                      "rows": [{"accountId": 13579, "accountName": "Acme"}],
                      "dataInfo": {"recordCount": 2, "pageCount": 1, "cursor": {"next": null}},
                      "metrics": {"recordCount": 1, "primaryValue": 180, "secondaryIndex": 26}
                    }
                    """.trimIndent()
                )
        )

        val client = AgentlyClient(
            endpoints = mapOf(
                "appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/'))
            )
        )
        val loader = makeForgeAgentlyDataSourceLoader(client)

        val result = loader(
            ForgeRuntime.DataSourceFetchRequest(
                windowId = "w1",
                dataSourceRef = "entity_performance_profile",
                dataSource = DataSourceDef(
                    service = ServiceDef(
                        endpoint = "agentlyAPI",
                        uri = "/v1/api/datasources/entity_performance_profile/fetch",
                        method = "POST"
                    )
                ),
                input = InputState(fetch = true)
            )
        )

        val recorded = server.takeRequest()
        assertEquals("/v1/api/datasources/entity_performance_profile/fetch", recorded.path)
        assertEquals(13579L, result?.rows?.firstOrNull()?.get("accountId"))
        assertEquals(mapOf("recordCount" to 2L, "pageCount" to 1L, "cursor" to mapOf("next" to null)), result?.dataInfo)
        assertEquals(mapOf("recordCount" to 1L, "primaryValue" to 180L, "secondaryIndex" to 26L), result?.metrics)
        assertNull(result?.response)
        assertEquals(1, server.requestCount)
    }

    @Test
    fun `loader does not treat dataInfo as forge metrics when metrics are absent`() = runBlocking {
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody(
                    """
                    {
                      "rows": [],
                      "dataInfo": {"recordCount": 3, "pageCount": 1}
                    }
                    """.trimIndent()
                )
        )

        val client = AgentlyClient(
            endpoints = mapOf(
                "appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/'))
            )
        )
        val loader = makeForgeAgentlyDataSourceLoader(client)

        val result = loader(
            ForgeRuntime.DataSourceFetchRequest(
                windowId = "w1",
                dataSourceRef = "account_lookup",
                dataSource = DataSourceDef(
                    service = ServiceDef(
                        endpoint = "agentlyAPI",
                        uri = "/v1/api/datasources/account_lookup/fetch",
                        method = "POST"
                    )
                ),
                input = InputState(fetch = true)
            )
        )

        assertEquals(mapOf("recordCount" to 3L, "pageCount" to 1L), result?.dataInfo)
        assertTrue(result?.metrics?.isEmpty() == true)
    }

    @Test
    fun `loader adapts scheduler API to forge rows and paging`() = runBlocking {
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody(
                    """
                    {"data":{"schedules":[
                      {"id":"one","name":"Hello World","agentRef":"example","enabled":false,"scheduleType":"cron"},
                      {"id":"two","name":"Other","agentRef":"example","enabled":true,"scheduleType":"interval"}
                    ]}}
                    """.trimIndent()
                )
        )
        val client = AgentlyClient(
            endpoints = mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
        )

        val result = makeForgeAgentlyDataSourceLoader(client)(
            ForgeRuntime.DataSourceFetchRequest(
                windowId = "automation",
                dataSourceRef = "schedules",
                dataSource = DataSourceDef(
                    service = ServiceDef(endpoint = "agentlyAPI", uri = "/v1/api/agently/scheduler/", method = "GET"),
                    paging = com.viant.forgeandroid.runtime.PagingDef(size = 10, enabled = true)
                ),
                input = InputState(filter = mapOf("name" to "hello"), fetch = true)
            )
        )

        assertEquals("/v1/api/agently/scheduler/", server.takeRequest().path)
        assertEquals(listOf("one"), result?.rows?.map { it["id"] })
        assertEquals(1, result?.metrics?.get("totalCount"))
    }

    @Test
    fun `workspace agent lookup uses canonical public agents endpoint`() = runBlocking {
        server.enqueue(
            MockResponse()
                .setHeader("Content-Type", "application/json")
                .setBody(
                    """
                    {"agentInfos":[
                      {"id":"example","name":"Example","internal":false}
                    ]}
                    """.trimIndent()
                )
        )
        val client = AgentlyClient(
            endpoints = mapOf("appAPI" to EndpointConfig(baseUrl = server.url("/").toString().trimEnd('/')))
        )

        val result = makeForgeAgentlyDataSourceLoader(client)(
            ForgeRuntime.DataSourceFetchRequest(
                windowId = "automation",
                dataSourceRef = "agentsLov",
                dataSource = DataSourceDef(
                    service = ServiceDef(endpoint = "agentlyAPI", uri = "/v1/workspace/metadata/publicagents", method = "GET"),
                    selectors = com.viant.forgeandroid.runtime.SelectorDef(data = "agentInfos")
                ),
                input = InputState(fetch = true)
            )
        )

        assertEquals(listOf("example"), result?.rows?.map { it["id"] })
    }
}
