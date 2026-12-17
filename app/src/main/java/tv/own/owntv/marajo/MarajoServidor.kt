package tv.own.owntv.marajo

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import okhttp3.OkHttpClient
import okhttp3.Request
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.net.URI
import java.net.URLEncoder
import java.util.concurrent.ConcurrentHashMap

/**
 * Serve a interface Marajó (a mesma da versão web) dentro do WebView.
 *
 * A página roda em `http://127.0.0.1:8642/`, mas nada nesse endereço sai para a
 * rede: o WebView entrega cada pedido aqui, que responde os arquivos dos assets
 * e faz as chamadas de verdade pelo OkHttp do app — o mesmo cliente do player,
 * com o User-Agent que os painéis de IPTV aceitam.
 *
 * Os caminhos são os mesmos que o `serve.py` da versão web atende, então o
 * `app.js` não precisou saber que agora roda dentro do APK.
 */
object MarajoServidor {

    const val HOST = "127.0.0.1"
    const val PORTA = 8642
    const val BASE = "http://$HOST:$PORTA/"

    private const val PASTA = "marajo"
    private const val ESPN = "https://site.api.espn.com/apis/site/v2/sports/"
    private const val ESPN_BUSCA = "https://site.api.espn.com/apis/common/v3/search"

    /** Cache curto do calendário/escudo: a tela de futebol pede o mesmo dia muitas vezes. */
    private val cache = ConcurrentHashMap<String, Par>(64)
    private data class Par(val quando: Long, val corpo: String, val validade: Long)

    fun responde(url: String?): Boolean =
        url != null && url.startsWith(BASE)

    fun responder(ctx: Context, req: WebResourceRequest, http: OkHttpClient): WebResourceResponse? {
        val uri: Uri = req.url ?: return null
        if (uri.host != HOST || uri.port != PORTA) return null
        val caminho = uri.path ?: "/"
        return try {
            when (caminho) {
                "/", "/index.html" -> html(ctx)
                "/app.css" -> asset(ctx, "app.css", "text/css")
                "/app.js" -> asset(ctx, "app.js", "application/javascript")
                "/hls.min.js" -> asset(ctx, "hls.min.js", "application/javascript")
                "/proxy" -> proxy(req, http)
                "/hls" -> playlist(req, http)
                "/espn" -> espn(req, http)
                "/escudo" -> escudo(req, http)
                else -> texto("não encontrado", 404)
            }
        } catch (e: Exception) {
            json("""{"error":"${(e.message ?: "falhou").replace('"', '\'')}"}""", 502)
        }
    }

    // ------------------------------------------------------------------ assets

    private fun asset(ctx: Context, nome: String, mime: String): WebResourceResponse {
        val bytes = ctx.assets.open("$PASTA/$nome").use { it.readBytes() }
        return WebResourceResponse(
            mime, "utf-8", 200, "OK",
            mapOf("Cache-Control" to "no-store"),
            ByteArrayInputStream(bytes),
        )
    }

    /** O index entra com a configuração dos servidores já embutida (ver [MarajoFontes]). */
    private fun html(ctx: Context): WebResourceResponse {
        var txt = ctx.assets.open("$PASTA/index.html").use { it.readBytes() }.toString(Charsets.UTF_8)
        val cfg = MarajoWeb.configInicial
        if (!cfg.isNullOrBlank()) txt = injeta(txt, "window.__MARAJO_CFG__ = $cfg;")
        // a versão que a página mostra em Ajustes é a do APK, não a do arquivo web
        val versao = tv.own.owntv.BuildConfig.VERSION_NAME
        txt = injeta(txt, "window.__MARAJO_VERSAO__ = ${JSONObject.quote(versao)};")
        val bytes = txt.toByteArray(Charsets.UTF_8)
        return WebResourceResponse(
            "text/html", "utf-8", 200, "OK",
            mapOf("Cache-Control" to "no-store"),
            ByteArrayInputStream(bytes),
        )
    }

    /** Põe um script no começo do `<head>` da página (ou antes dela, se não houver). */
    private fun injeta(pagina: String, corpo: String): String {
        val tag = "</head>"
        val script = "<script>$corpo</script>"
        return if (pagina.contains(tag)) pagina.replaceFirst(tag, script + tag) else script + pagina
    }

    // ------------------------------------------------------------------- proxy

    /**
     * `/proxy?u=<endereço>`: passa qualquer coisa (API do painel, JSON, capa).
     * O corpo é transmitido, não carregado inteiro: um filme de 2 GB não cabe na memória.
     */
    private fun proxy(req: WebResourceRequest, http: OkHttpClient): WebResourceResponse {
        val alvo = req.url?.getQueryParameter("u").orEmpty()
        if (!alvo.startsWith("http://") && !alvo.startsWith("https://")) return json("""{"error":"só http/https"}""", 400)

        val builder = Request.Builder().url(alvo).get()
        req.requestHeaders.forEach { (k, v) ->
            if (k.equals("Range", true) || k.equals("If-None-Match", true) || k.equals("Accept", true)) {
                runCatching { builder.header(k, v) }
            }
        }
        val resposta = http.newCall(builder.build()).execute()
        val corpo = resposta.body
        val cabecalhos = HashMap<String, String>()
        corrida(resposta.header("Content-Type")).let { cabecalhos["Content-Type"] = it }
        resposta.header("Content-Length")?.let { cabecalhos["Content-Length"] = it }
        resposta.header("Content-Range")?.let { cabecalhos["Content-Range"] = it }
        resposta.header("Accept-Ranges")?.let { cabecalhos["Accept-Ranges"] = it }

        val mime = corrida(resposta.header("Content-Type")).substringBefore(';')
        return WebResourceResponse(
            mime.ifBlank { "application/octet-stream" },
            null,
            resposta.code.coerceIn(200, 599),
            resposta.message.ifBlank { "OK" },
            cabecalhos,
            corpo.byteStream(),
        )
    }

    private fun corrida(tipo: String?): String = tipo ?: "application/octet-stream"

    // --------------------------------------------------------------------- HLS

    /**
     * `/hls?u=<endereço>`: baixa a playlist e reescreve os endereços internos
     * (`#EXT-X-KEY`, `#EXT-X-MAP` e as linhas dos pedaços) para passarem por
     * aqui também — sem isso o player busca o pedaço direto no painel e o CORS
     * do WebView barra.
     */
    private fun playlist(req: WebResourceRequest, http: OkHttpClient): WebResourceResponse {
        val alvo = req.url?.getQueryParameter("u").orEmpty()
        if (!alvo.startsWith("http")) return json("""{"error":"só http/https"}""", 400)
        val resposta = http.newCall(Request.Builder().url(alvo).get().build()).execute()
        resposta.use {
            if (!it.isSuccessful) return texto("playlist não abriu (${it.code})", it.code)
            val txt = it.body.string()
            val reescrito = reescrever(txt, alvo)
            return WebResourceResponse(
                "application/vnd.apple.mpegurl", "utf-8", 200, "OK",
                mapOf("Cache-Control" to "no-store"),
                ByteArrayInputStream(reescrito.toByteArray(Charsets.UTF_8)),
            )
        }
    }

    fun reescrever(txt: String, base: String): String {
        val dir = runCatching { URI(base) }.getOrNull()
        fun passa(endereco: String): String {
            val absoluto = runCatching { dir?.resolve(endereco)?.toString() }.getOrNull() ?: endereco
            return "/hls?u=" + URLEncoder.encode(absoluto, "UTF-8")
        }
        val sb = StringBuilder()
        for (linha in txt.lineSequence()) {
            val s = linha.trim()
            when {
                s.isEmpty() -> sb.append(linha).append('\n')
                s.startsWith("#") -> {
                    sb.append(
                        Regex("(URI=\")([^\"]+)(\")").replace(linha) { m ->
                            m.groupValues[1] + passa(m.groupValues[2]) + m.groupValues[3]
                        }
                    ).append('\n')
                }
                else -> sb.append(passa(s)).append('\n')
            }
        }
        return sb.toString()
    }

    // -------------------------------------------------------------------- ESPN

    private fun espn(req: WebResourceRequest, http: OkHttpClient): WebResourceResponse {
        val rota = req.url?.getQueryParameter("rota").orEmpty()
        val dia = req.url?.getQueryParameter("d").orEmpty()
        if (!Regex("^[a-z]+(/[a-z0-9.]+){0,2}$").matches(rota)) return json("""{"error":"rota inválida"}""", 400)
        if (!Regex("^\\d{8}$").matches(dia)) return json("""{"error":"dia inválido"}""", 400)
        val chave = "espn|$rota|$dia"
        return comCache(chave, 10 * 60_000L) {
            buscar(http, "$ESPN$rota/scoreboard?dates=$dia").also { corpo ->
                if (corpo == null) return@comCache null
                JSONObject(corpo) // só grava o que é JSON de verdade
            }
        }
    }

    /** `/escudo?time=Nome`: o escudo de um time pelo nome (quando o jogo não veio do calendário). */
    private fun escudo(req: WebResourceRequest, http: OkHttpClient): WebResourceResponse {
        val nome = req.url?.getQueryParameter("time").orEmpty().trim()
        if (nome.length < 3) return json("""{"error":"informe ?time="}""", 400)
        val chave = "escudo|" + nome.lowercase()
        return comCache(chave, 30L * 24 * 3600 * 1000) {
            val busca = "$ESPN_BUSCA?query=" + URLEncoder.encode(nome, "UTF-8") + "&limit=8&type=team"
            val corpo = buscar(http, busca)
            val time = if (corpo == null) null else escolheTime(corpo, nome)
            JSONObject()
                .put("time", nome)
                .put("nome", time?.optString("displayName").orEmpty())
                .put("logo", logoDe(time))
                .toString()
        }
    }

    private fun escolheTime(corpo: String, nome: String): JSONObject? {
        val raiz = runCatching { JSONObject(corpo) }.getOrNull() ?: return null
        val lista = raiz.optJSONArray("results") ?: raiz.optJSONArray("items") ?: return null
        val candidatos = ArrayList<JSONObject>()
        for (i in 0 until lista.length()) {
            val o = lista.optJSONObject(i) ?: continue
            if (o.optString("type") != "team") continue
            if (o.optJSONArray("logos") == null) continue
            candidatos.add(o)
        }
        if (candidatos.isEmpty()) return null
        val alvo = semAcento(nome)
        return candidatos.firstOrNull { semAcento(it.optString("displayName")) == alvo } ?: candidatos.first()
    }

    private fun logoDe(time: JSONObject?): String {
        val logos = time?.optJSONArray("logos") ?: return ""
        var primeiro = ""
        for (i in 0 until logos.length()) {
            val l = logos.optJSONObject(i) ?: continue
            val href = l.optString("href")
            if (href.isBlank()) continue
            if (primeiro.isBlank()) primeiro = href
            val rel = l.optJSONArray("rel") ?: continue
            for (j in 0 until rel.length()) if (rel.optString(j) == "default") return href
        }
        return primeiro
    }

    private fun semAcento(txt: String): String {
        val normal = java.text.Normalizer.normalize(txt, java.text.Normalizer.Form.NFD)
        return normal.replace(Regex("\\p{Mn}+"), "").lowercase().trim()
    }

    private fun buscar(http: OkHttpClient, url: String): String? = runCatching {
        http.newCall(
            Request.Builder().url(url).header("Accept", "application/json").get().build()
        ).execute().use { if (it.isSuccessful) it.body.string() else null }
    }.getOrNull()

    // ------------------------------------------------------------------ helpers

    private fun comCache(chave: String, validade: Long, produz: () -> String?): WebResourceResponse {
        val agora = System.currentTimeMillis()
        cache[chave]?.let { if (agora - it.quando < it.validade) return json(it.corpo, 200) }
        val corpo = produz() ?: return cache[chave]?.let { json(it.corpo, 200) }
            ?: json("""{"error":"fonte indisponível"}""", 503)
        cache[chave] = Par(agora, corpo, validade)
        return json(corpo, 200)
    }

    private fun json(corpo: String, status: Int = 200) = WebResourceResponse(
        "application/json", "utf-8", status, if (status == 200) "OK" else "erro",
        mapOf("Cache-Control" to "no-store"),
        ByteArrayInputStream(corpo.toByteArray(Charsets.UTF_8)),
    )

    private fun texto(corpo: String, status: Int) = WebResourceResponse(
        "text/plain", "utf-8", status, "erro", emptyMap(),
        ByteArrayInputStream(corpo.toByteArray(Charsets.UTF_8)),
    )
}
