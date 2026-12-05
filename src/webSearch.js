import { TAVILY_API_KEY } from "./config.js";

const SEARCH_TIMEOUT_MS = 12000;

async function searchTavily(query) {
  const response = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      api_key: TAVILY_API_KEY,
      query,
      search_depth: "basic",
      max_results: 4,
      include_answer: true,
    }),
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });

  if (!response.ok) throw new Error(`Tavily HTTP ${response.status}`);
  const data = await response.json();

  const results = [];
  if (data.answer) {
    results.push({
      title: "Ringkasan Cepat",
      content: data.answer,
      url: "",
    });
  }

  if (Array.isArray(data.results)) {
    results.push(...data.results);
  }

  return results;
}

async function searchDuckDuckGo(query) {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;

  const res = await fetch(url, {
    signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
  });
  if (!res.ok) return [];

  const data = await res.json();
  const results = [];

  if (data.Answer) {
    results.push({
      title: "Direct Answer",
      content: data.Answer,
      url: "",
    });
  }

  if (data.AbstractText) {
    results.push({
      title: data.Heading || "DuckDuckGo Answer",
      content: data.AbstractText,
      url: data.AbstractURL,
    });
  }

  if (Array.isArray(data.RelatedTopics)) {
    for (const topic of data.RelatedTopics) {
      if (results.length >= 4) break;
      if (topic.Text) {
        results.push({
          title: topic.Text.split(" - ")[0],
          content: topic.Text,
          url: topic.FirstURL,
        });
      } else if (Array.isArray(topic.Topics)) {
        for (const sub of topic.Topics) {
          if (results.length >= 4) break;
          if (sub.Text) {
            results.push({
              title: sub.Text.split(" - ")[0],
              content: sub.Text,
              url: sub.FirstURL,
            });
          }
        }
      }
    }
  }

  return results;
}

export async function searchWeb(query) {
  const cleanQuery = String(query || "").trim();
  if (!cleanQuery) return "Query pencarian kosong.";

  try {
    let results = [];

    if (TAVILY_API_KEY) {
      try {
        results = await searchTavily(cleanQuery);
      } catch (tavilyErr) {
        console.warn("Tavily gagal, fallback ke DuckDuckGo:", tavilyErr.message);
      }
    }

    // Fallback ke DuckDuckGo jika Tavily gagal, kuota habis, atau API Key kosong
    if (!results || results.length === 0) {
      results = await searchDuckDuckGo(cleanQuery);
    }

    if (!results || results.length === 0) {
      return `Tidak ada hasil relevan yang ditemukan untuk pencarian: "${cleanQuery}".`;
    }

    return results
      .map((r, i) => {
        const title = r.title || "Tanpa Judul";
        const content = String(r.content || "")
          .replace(/\s+/g, " ")
          .trim()
          .slice(0, 600);
        const url = r.url ? `\nSumber: ${r.url}` : "";
        return `[${i + 1}] ${title}\nRingkasan: ${content}${url}`;
      })
      .join("\n\n");
  } catch (err) {
    console.error("Web Search Error:", err.message);
    return `Gagal mengambil data web untuk: "${cleanQuery}".`;
  }
}