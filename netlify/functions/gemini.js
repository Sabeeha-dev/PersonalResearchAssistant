// Netlify functions run in Node 18+ which has global native fetch. No require('node-fetch') needed.

exports.handler = async function (event, context) {
  // Only allow POST requests
  if (event.httpMethod !== 'POST') {
    return {
      statusCode: 405,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ error: 'Method Not Allowed. Use POST.' }),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: 'Gemini API key is not configured in environment variables (GEMINI_API_KEY). Please set this variable in your Netlify dashboard.',
      }),
    };
  }

  try {
    const body = JSON.parse(event.body || '{}');
    const { action, topic, sourceContent, topicA, topicB } = body;

    if (!action) {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Missing action parameter.' }),
      };
    }

    // Build the system prompt and instructions depending on the action
    let prompt = '';
    
    if (action === 'research') {
      if (!topic) {
        return {
          statusCode: 400,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Research topic is required.' }),
        };
      }
      prompt = `Analyze the following research topic: "${topic}".
${sourceContent ? `Optional Source Content/Context: "${sourceContent}"` : ''}

Provide key insights (exactly 5 bullet points), opportunities (3-4 bullet points), risks (3-4 bullet points), and a final recommendation (2-3 sentences).

You MUST respond ONLY with a JSON object matching this schema:
{
  "keyInsights": ["insight 1", "insight 2", "insight 3", "insight 4", "insight 5"],
  "opportunities": ["opportunity 1", "opportunity 2", "opportunity 3", "opportunity 4"],
  "risks": ["risk 1", "risk 2", "risk 3", "risk 4"],
  "finalRecommendation": "Recommendation sentence 1. Sentence 2. Sentence 3."
}`;
    } else if (action === 'score') {
      if (!topic) {
        return {
          statusCode: 400,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Research topic is required to analyze quality score.' }),
        };
      }
      prompt = `Evaluate the research quality and credibility of the topic: "${topic}".
${sourceContent ? `Optional Source Content/Context: "${sourceContent}"` : ''}

Provide an overall quality score between 0 and 100, a confidence level (Low, Medium, or High), and a summary of the overall research quality (2-3 sentences).

You MUST respond ONLY with a JSON object matching this schema:
{
  "score": 85, // number from 0 to 100
  "confidenceLevel": "High", // "Low" | "Medium" | "High"
  "qualityAssessment": "Detailed quality evaluation summary."
}`;
    } else if (action === 'compare') {
      if (!topicA || !topicB) {
        return {
          statusCode: 400,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Both Topic A and Topic B are required for comparison.' }),
        };
      }
      prompt = `Compare and contrast two research topics:
Topic A: "${topicA}"
Topic B: "${topicB}"

Provide similarities (3-4 bullet points), differences (3-4 bullet points), strengths of both (3-4 bullet points), weaknesses of both (3-4 bullet points), and a final comparative recommendation (2-3 sentences).

You MUST respond ONLY with a JSON object matching this schema:
{
  "similarities": ["similarity 1", "similarity 2", ...],
  "differences": ["difference 1", "difference 2", ...],
  "strengths": ["strength 1", "strength 2", ...],
  "weaknesses": ["weakness 1", "weakness 2", ...],
  "finalRecommendation": "Comparative recommendation text."
}`;
    } else if (action === 'full_report') {
      if (!topic) {
        return {
          statusCode: 400,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ error: 'Research topic is required.' }),
        };
      }
      prompt = `Generate a comprehensive and detailed research report on the topic: "${topic}".
${sourceContent ? `Optional Source Content/Context: "${sourceContent}"` : ''}

Provide an Executive Summary (1-2 paragraphs), Key Insights (5-6 points), Opportunities (4 points), Risks (4 points), Market Trends (3-4 points), Challenges (3-4 points), Strategic Recommendations (3-4 action-oriented points), and a Final Conclusion (1-2 paragraphs).

You MUST respond ONLY with a JSON object matching this schema:
{
  "executiveSummary": "Detailed executive summary text.",
  "keyInsights": ["insight 1", "insight 2", ...],
  "opportunities": ["opportunity 1", "opportunity 2", ...],
  "risks": ["risk 1", "risk 2", ...],
  "marketTrends": ["trend 1", "trend 2", ...],
  "challenges": ["challenge 1", "challenge 2", ...],
  "strategicRecommendations": ["recommendation 1", "recommendation 2", ...],
  "finalConclusion": "Detailed final conclusion text."
}`;
    } else {
      return {
        statusCode: 400,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: `Unknown action: ${action}` }),
      };
    }

    // Call the Gemini API
    const model = 'gemini-2.5-flash';
    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

    const payload = {
      contents: [
        {
          parts: [
            { text: prompt }
          ]
        }
      ],
      generationConfig: {
        responseMimeType: 'application/json',
        temperature: 0.2
      }
    };

    const response = await fetch(geminiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    if (!response.ok) {
      const errorText = await response.text();
      return {
        statusCode: response.status,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          error: `Gemini API returned an error: ${response.statusText}`,
          details: errorText
        }),
      };
    }

    const data = await response.json();
    
    // Check if the response matches expected structure
    if (!data.candidates || data.candidates.length === 0 || !data.candidates[0].content || !data.candidates[0].content.parts || data.candidates[0].content.parts.length === 0) {
      return {
        statusCode: 502,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ error: 'Invalid response structure from Gemini API', details: data }),
      };
    }

    const responseText = data.candidates[0].content.parts[0].text;
    
    // Try to parse the response text as JSON to make sure it is clean before sending it back
    let parsedResult;
    try {
      parsedResult = JSON.parse(responseText);
    } catch (e) {
      // In case there are formatting issues (e.g. code fences), try to clean it
      const cleaned = responseText.replace(/```json\s?/g, '').replace(/```\s?$/g, '').trim();
      parsedResult = JSON.parse(cleaned);
    }

    return {
      statusCode: 200,
      headers: {
        'Content-Type': 'application/json',
        'Access-Control-Allow-Origin': '*' // Helper for local dev if needed
      },
      body: JSON.stringify({
        success: true,
        action,
        data: parsedResult
      }),
    };

  } catch (error) {
    console.error('Error in Netlify Function:', error);
    return {
      statusCode: 500,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        error: 'An internal error occurred in the serverless backend.',
        details: error.message,
      }),
    };
  }
};
