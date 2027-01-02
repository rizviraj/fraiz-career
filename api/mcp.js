import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";

const READ_ONLY = {
    readOnlyHint: true,
    openWorldHint: false
};

function send(res, status, body) {
    return res.status(status).json(body);
}

async function redisCommand(command) {
    const url = process.env.UPSTASH_REDIS_REST_URL;
    const token = process.env.UPSTASH_REDIS_REST_TOKEN;

    if (!url || !token) {
        throw new Error("Redis configuration is missing.");
    }

    const response = await fetch(url, {
        method: "POST",
        headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
        },
        body: JSON.stringify(command)
    });

    if (!response.ok) {
        throw new Error("Redis request failed.");
    }

    return response.json();
}

function createCareerMcpServer(contextToken) {
    const server = new McpServer({
        name: "fraiz-career",
        version: "1.0.0"
    });

    server.registerTool(
        "get_candidate_context",
        {
            title: "Get Candidate and Job Context",
            description:
                "Retrieves the candidate's CV profile and the selected job vacancy. " +
                "Use this tool before analysing job suitability, identifying skill gaps, " +
                "or tailoring the candidate's CV. Never invent candidate information.",
            inputSchema: {},
            annotations: READ_ONLY
        },
        async () => {
            if (!contextToken) {
                throw new Error("Candidate context token is missing.");
            }

            if (!/^[0-9a-f-]{36}$/i.test(contextToken)) {
                throw new Error("Invalid candidate context token.");
            }

            const key = `fraiz:context:${contextToken}`;

            const result = await redisCommand([
                "GET",
                key
            ]);

            if (!result.result) {
                throw new Error(
                    "Candidate context was not found or has expired."
                );
            }

            const context = JSON.parse(result.result);

            return {
                content: [
                    {
                        type: "text",
                        text: JSON.stringify(context)
                    }
                ]
            };
        }
    );

    return server;
}

export default async function handler(req, res) {

    if (req.method !== "POST") {
        res.setHeader("Allow", "POST");
        return send(res, 405, {
            error: "Method not allowed."
        });
    }

    const contextToken = req.query?.token;

    if (
        typeof contextToken !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(contextToken)
    ) {
        return send(res, 400, {
            error: "Invalid or missing context token."
        });
    }

    const server = createCareerMcpServer(contextToken);

    const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined
    });

    res.on("close", () => {
        transport.close();
        server.close();
    });

    try {
        await server.connect(transport);

        await transport.handleRequest(
            req,
            res,
            req.body
        );

    } catch (error) {
        console.error("MCP request failed:", error.message);

        if (!res.headersSent) {
            return send(res, 500, {
                error: "MCP request failed."
            });
        }
    }
}
