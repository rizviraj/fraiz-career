
const CONTEXT_TTL_SECONDS = 600;
const MAX_BODY_BYTES = 50 * 1024;

function send(res, status, body) {
  return res.status(status).json(body);
}

function isValidContext(context) {
  if (!context || typeof context !== "object") return false;

  const candidate = context.candidate;
  const job = context.selectedJob;

  return (
    candidate &&
    typeof candidate.fullName === "string" &&
    typeof candidate.professionalSummary === "string" &&
    Array.isArray(candidate.technicalSkills) &&
    Array.isArray(candidate.workExperience) &&
    Array.isArray(candidate.education) &&
    job &&
    typeof job.id === "string" &&
    typeof job.title === "string" &&
    typeof job.company === "string" &&
    typeof job.description === "string"
  );
}

async function redisCommand(command) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token) {
    throw new Error("Redis environment variables are missing.");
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

export default async function handler(req, res) {
  if (req.method !== "POST" && req.method !== "GET") {
    res.setHeader("Allow", "POST, GET");
    return send(res, 405, { error: "Method not allowed." });
  }

  try {
    if (req.method === "POST") {
      const body = req.body;

      if (!body || !isValidContext(body.context)) {
        return send(res, 400, { error: "Invalid context payload." });
      }

      const serialized = JSON.stringify(body.context);

      if (Buffer.byteLength(serialized, "utf8") > MAX_BODY_BYTES) {
        return send(res, 413, { error: "Context payload is too large." });
      }

      const token = crypto.randomUUID();
      const key = `fraiz:context:${token}`;

      await redisCommand([
        "SET",
        key,
        serialized,
        "EX",
        CONTEXT_TTL_SECONDS
      ]);

      return send(res, 201, {
        token,
        expiresIn: CONTEXT_TTL_SECONDS
      });
    }

    const token = req.query.token;

    if (
      typeof token !== "string" ||
      !/^[0-9a-f-]{36}$/i.test(token)
    ) {
      return send(res, 400, { error: "Invalid or missing token." });
    }

    const key = `fraiz:context:${token}`;
    const result = await redisCommand(["GET", key]);

    if (!result.result) {
      return send(res, 404, {
        error: "Context not found or expired."
      });
    }

    return send(res, 200, {
      context: JSON.parse(result.result)
    });

  } catch (error) {
    console.error("Context API error:", error.message);

    return send(res, 500, {
      error: "Unable to process context request."
    });
  }
}

