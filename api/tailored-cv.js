
const RESULT_TTL_SECONDS = 600;
const MAX_BODY_BYTES = 100 * 1024;

function send(res, status, body) {
  return res.status(status).json(body);
}

function isStringArray(value) {
  return (
    Array.isArray(value) &&
    value.every(item => typeof item === "string")
  );
}

function isValidWorkExperience(item) {
  return (
    item &&
    typeof item === "object" &&
    typeof item.jobTitle === "string" &&
    typeof item.company === "string" &&
    typeof item.location === "string" &&
    typeof item.startDate === "string" &&
    typeof item.endDate === "string" &&
    isStringArray(item.responsibilities)
  );
}

function isValidEducation(item) {
  return (
    item &&
    typeof item === "object" &&
    typeof item.qualification === "string" &&
    typeof item.institution === "string" &&
    typeof item.graduationYear === "string"
  );
}

function isValidTailoredCV(cv) {
  if (!cv || typeof cv !== "object") return false;

  return (
    typeof cv.fullName === "string" &&
    typeof cv.email === "string" &&
    typeof cv.phone === "string" &&
    typeof cv.location === "string" &&
    typeof cv.professionalSummary === "string" &&
    isStringArray(cv.technicalSkills) &&
    Array.isArray(cv.workExperience) &&
    cv.workExperience.every(isValidWorkExperience) &&
    Array.isArray(cv.education) &&
    cv.education.every(isValidEducation) &&
    isStringArray(cv.certifications) &&
    isStringArray(cv.matchedKeywords) &&
    isStringArray(cv.improvementNotes)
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
    return send(res, 405, {
      error: "Method not allowed."
    });
  }

  try {
    if (req.method === "POST") {
      const { contextToken, tailoredCV } = req.body || {};

      if (
        typeof contextToken !== "string" ||
        !/^[0-9a-f-]{36}$/i.test(contextToken)
      ) {
        return send(res, 400, {
          error: "Invalid or missing context token."
        });
      }

      if (!isValidTailoredCV(tailoredCV)) {
        return send(res, 400, {
          error: "Invalid tailored CV payload."
        });
      }

      const serialized = JSON.stringify(tailoredCV);

      if (Buffer.byteLength(serialized, "utf8") > MAX_BODY_BYTES) {
        return send(res, 413, {
          error: "Tailored CV payload is too large."
        });
      }

      const key = `fraiz:tailored-cv:${contextToken}`;

      await redisCommand([
        "SET",
        key,
        serialized,
        "EX",
        RESULT_TTL_SECONDS
      ]);

      return send(res, 201, {
        success: true,
        message: "Tailored CV saved successfully.",
        expiresIn: RESULT_TTL_SECONDS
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

    const key = `fraiz:tailored-cv:${contextToken}`;
    const result = await redisCommand(["GET", key]);

    if (!result.result) {
      return send(res, 404, {
        error: "Tailored CV not found or expired."
      });
    }

    return send(res, 200, {
      tailoredCV: JSON.parse(result.result)
    });

  } catch (error) {
    console.error("Tailored CV API error:", error.message);

    return send(res, 500, {
      error: "Unable to process tailored CV request."
    });
  }
}
