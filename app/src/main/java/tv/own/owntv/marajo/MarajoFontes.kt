package tv.own.owntv.marajo

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import org.json.JSONArray
import org.json.JSONObject
import org.koin.core.context.GlobalContext
import tv.own.owntv.core.database.dao.SourceDao
import tv.own.owntv.core.model.SourceType
import tv.own.owntv.core.repository.activeProfileSources
import tv.own.owntv.core.settings.SettingsRepository

/**
 * Os servidores que a pessoa já cadastrou no app viram a configuração inicial
 * da interface Marajó — abrir nela não pede para digitar endereço, usuário e
 * senha de novo, e nada fica mais de um lado do que do outro.
 *
 * Se a pessoa já tiver mexido na interface (localStorage), o que está lá manda:
 * o que vai aqui só preenche a primeira abertura.
 */
object MarajoFontes {

    suspend fun configJson(): String? = withContext(Dispatchers.IO) {
        runCatching {
            val settings = GlobalContext.get().get<SettingsRepository>()
            val dao = GlobalContext.get().get<SourceDao>()
            val fontes = activeProfileSources(settings, dao).first().sources

            val xtream = fontes.filter { it.type == SourceType.XTREAM && it.url.isNotBlank() }
            val m3u = fontes.filter { it.type == SourceType.M3U && it.url.isNotBlank() }

            val raiz = JSONObject()
            when {
                xtream.isNotEmpty() -> {
                    raiz.put("mode", "xtream")
                    val lista = JSONArray()
                    xtream.forEachIndexed { i, s ->
                        lista.put(
                            JSONObject()
                                .put("id", "srv${i + 1}")
                                .put("name", s.name.ifBlank { "Servidor ${i + 1}" })
                                .put("url", s.url.trimEnd('/'))
                                .put("user", s.username)
                                .put("pass", s.password)
                                .put("on", true)
                        )
                    }
                    raiz.put("servers", lista)
                }
                m3u.isNotEmpty() -> {
                    raiz.put("mode", "m3u")
                    val lista = JSONArray()
                    m3u.forEachIndexed { i, s ->
                        lista.put(
                            JSONObject()
                                .put("id", "srv${i + 1}")
                                .put("name", s.name.ifBlank { "Lista ${i + 1}" })
                                .put("m3u", s.url)
                                .put("on", true)
                        )
                    }
                    raiz.put("servers", lista)
                }
                else -> return@runCatching null
            }
            raiz.toString()
        }.getOrNull()
    }
}
