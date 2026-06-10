// Netlify Function — Proxy sécurisé vers l'API Gemini
exports.handler = async (event) => {
    const headers = {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Headers': 'Content-Type',
        'Content-Type': 'application/json',
    };

    if (event.httpMethod === 'OPTIONS') {
        return { statusCode: 200, headers, body: JSON.stringify({}) };
    }

    // Route de test GET : vérifie que la function tourne + que la clé est là
    if (event.httpMethod === 'GET') {
        const hasKey = !!process.env.GEMINI_API_KEY;
        return {
            statusCode: 200, headers,
            body: JSON.stringify({ ok: true, keyPresent: hasKey, message: 'Function active' })
        };
    }

    if (event.httpMethod !== 'POST') {
        return { statusCode: 405, headers, body: JSON.stringify({ error: 'Méthode non autorisée' }) };
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Clé API GEMINI_API_KEY absente des variables d\'environnement Netlify' }) };
    }

    let body;
    try {
        body = JSON.parse(event.body || '{}');
    } catch(e) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'JSON invalide dans le body', detail: e.message }) };
    }

    const { imageBase64, mimeType = 'image/jpeg' } = body;
    if (!imageBase64) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: 'Champ imageBase64 manquant' }) };
    }

    // Vérifier la taille (Netlify limite à ~1Mo)
    const sizeKB = Math.round(imageBase64.length * 0.75 / 1024);
    if (imageBase64.length > 900000) {
        return { statusCode: 400, headers, body: JSON.stringify({ error: `Image trop grande (${sizeKB} Ko). Max ~675 Ko. Elle est redimensionnée côté client, essaie à nouveau.` }) };
    }

    const prompt = `Tu es un expert artisan menuisier. Analyse ce logo et réponds UNIQUEMENT en JSON valide (sans markdown, sans backticks, sans texte autour).

Format exact :
{
  "description": "description courte du logo en 1-2 phrases",
  "style": "moderne | classique | nature | minimaliste | vintage | luxe",
  "suggestion_bois": "contreplaque | mdf | hetre | chene",
  "raison_bois": "pourquoi ce bois en 1 phrase courte",
  "suggestion_technique": "relief | grave",
  "raison_technique": "pourquoi cette technique en 1 phrase courte",
  "suggestion_finition": "brut | huile | verni",
  "suggestion_couleur_logo": "bois | #hexcode",
  "suggestion_couleur_fond": "bois | transparent | #hexcode",
  "accroche": "phrase commerciale courte pour ce logo en bois",
  "score_complexite": 3
}`;

    try {
        const geminiRes = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${apiKey}`,
            {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: [{
                        parts: [
                            { text: prompt },
                            { inline_data: { mime_type: mimeType, data: imageBase64 } }
                        ]
                    }],
                    generationConfig: { temperature: 0.3, maxOutputTokens: 600 }
                })
            }
        );

        const rawText = await geminiRes.text();

        if (!geminiRes.ok) {
            return { statusCode: geminiRes.status, headers, body: JSON.stringify({ error: 'Erreur API Gemini', detail: rawText.substring(0, 500) }) };
        }

        let geminiData;
        try { geminiData = JSON.parse(rawText); }
        catch(e) { return { statusCode: 500, headers, body: JSON.stringify({ error: 'Réponse Gemini non parseable', detail: rawText.substring(0, 300) }) }; }

        const text = geminiData?.candidates?.[0]?.content?.parts?.[0]?.text || '';
        if (!text) {
            return { statusCode: 500, headers, body: JSON.stringify({ error: 'Gemini n\'a rien renvoyé', raw: JSON.stringify(geminiData).substring(0, 300) }) };
        }

        const clean = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
        let parsed;
        try { parsed = JSON.parse(clean); }
        catch(e) { return { statusCode: 200, headers, body: JSON.stringify({ ok: true, raw: text }) }; }

        return { statusCode: 200, headers, body: JSON.stringify({ ok: true, analyse: parsed }) };

    } catch(err) {
        return { statusCode: 500, headers, body: JSON.stringify({ error: 'Fetch échoué', detail: err.message }) };
    }
};
