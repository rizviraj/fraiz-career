import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";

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

    
  server.registerTool(
    "save_tailored_cv",
    {
      title: "Save Tailored CV",
      description:
        "Saves the completed tailored CV for the current candidate and selected job. Call this tool after generating the complete tailored CV. Preserve the candidate's actual experience, education, skills and contact information. Never invent qualifications or achievements.",

      inputSchema: {
        tailoredCV: z.object({
          fullName: z.string(),
          email: z.string(),
          phone: z.string(),
          location: z.string(),
          professionalSummary: z.string(),

          technicalSkills: z.array(z.string()),

          workExperience: z.array(
            z.object({
              jobTitle: z.string(),
              company: z.string(),
              location: z.string(),
              startDate: z.string(),
              endDate: z.string(),
              responsibilities: z.array(z.string())
            })
          ),

          education: z.array(
            z.object({
              qualification: z.string(),
              institution: z.string(),
              graduationYear: z.string()
            })
          ),

          certifications: z.array(z.string()),
          matchedKeywords: z.array(z.string()),
          improvementNotes: z.array(z.string())
        })
      }
    },

    async ({ tailoredCV }) => {
      if (!contextToken) {
        throw new Error("Candidate context token is missing.");
      }

      if (!/^[0-9a-f-]{36}$/i.test(contextToken)) {
        throw new Error("Invalid candidate context token.");
      }

      const serialized = JSON.stringify(tailoredCV);

      if (Buffer.byteLength(serialized, "utf8") > 100 * 1024) {
        throw new Error("Tailored CV payload is too large.");
      }

      const key = `fraiz:tailored-cv:${contextToken}`;

      await redisCommand([
        "SET",
        key,
        serialized,
        "EX",
        600
      ]);

      return {
        content: [
          {
            type: "text",
            text: "Tailored CV saved successfully. The candidate can now retrieve it in the Fraiz Career iOS app."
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
