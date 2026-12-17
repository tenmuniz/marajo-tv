package tv.own.owntv.marajo

import android.annotation.SuppressLint
import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Color as AndroidColor
import android.webkit.WebChromeClient
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.key.Key
import androidx.compose.ui.input.key.KeyEventType
import androidx.compose.ui.input.key.key
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.input.key.type
import androidx.compose.ui.viewinterop.AndroidView
import okhttp3.OkHttpClient
import org.json.JSONObject
import org.koin.core.context.GlobalContext

/**
 * A interface Marajó (a mesma da versão web) dentro do app.
 *
 * Um WebView carregando `http://127.0.0.1:8642/`, endereço que só existe aqui
 * dentro: [MarajoServidor] responde cada pedido com os arquivos da pasta
 * `assets/marajo` e faz as chamadas reais pelo OkHttp do app.
 *
 * O controle remoto funciona como no navegador: as setas e o OK viram teclas
 * para a página, que já tem navegação por foco. O botão Voltar vira Esc (fecha
 * player, detalhe e janelas); quando não há nada para fechar, sai do app.
 */
@SuppressLint("SetJavaScriptEnabled")
@Composable
fun MarajoWebScreen(modifier: Modifier = Modifier) {
    val ctx = androidx.compose.ui.platform.LocalContext.current
    val atividade = ctx.achaActivity()
    val http = remember { GlobalContext.get().get<OkHttpClient>() }

    var pronto by remember { mutableStateOf(false) }
    var carregou by remember { mutableStateOf(false) }
    var web by remember { mutableStateOf<WebView?>(null) }

    // rede de segurança: se a página não terminar de carregar, o app volta sozinho para a
    // interface nativa em vez de deixar a TV num quadro preto
    fun cairParaNativo() {
        if (MarajoWeb.mostrarNativo) return
        MarajoWeb.mostrarNativo = true
        atividade?.recreate()
    }
    LaunchedEffect(Unit) {
        kotlinx.coroutines.delay(15_000)
        if (!carregou) cairParaNativo()
    }

    LaunchedEffect(Unit) {
        // Relê a cada abertura: se o servidor for cadastrado na interface nativa
        // (tecla Menu) depois, a interface Marajó também passa a vê-lo. A página
        // só usa isto quando ela mesma ainda não tem configuração salva.
        MarajoWeb.configInicial = MarajoFontes.configJson()
        pronto = true
    }

    if (!pronto) {
        // meio segundo de preto: a página já abre com os servidores dentro
        Box(modifier.fillMaxSize().background(Color.Black))
        return
    }

    AndroidView(
        modifier = modifier
            .fillMaxSize()
            .onPreviewKeyEvent { e ->
                // tecla Menu: volta para a interface nativa desta sessão (MKV, guia, gravação)
                if (e.key == Key.Menu && e.type == KeyEventType.KeyUp) {
                    MarajoWeb.mostrarNativo = true
                    atividade?.recreate()
                    true
                } else false
            },
        factory = { contexto ->
            WebView(contexto).apply {
                setBackgroundColor(AndroidColor.BLACK)
                settings.javaScriptEnabled = true
                settings.domStorageEnabled = true
                settings.databaseEnabled = true
                settings.mediaPlaybackRequiresUserGesture = false
                settings.allowFileAccess = false
                settings.allowContentAccess = false
                settings.cacheMode = WebSettings.LOAD_DEFAULT
                settings.loadWithOverviewMode = false
                settings.useWideViewPort = false
                settings.setSupportZoom(false)
                isFocusable = true
                isFocusableInTouchMode = true
                // a página passa a receber as teclas pela ponte nativa (MainActivity);
                // sem esta marca ela contaria a mesma seta duas vezes
                val ponteAtiva = "window.__marajoPonte = true"
                webViewClient = object : WebViewClient() {
                    override fun shouldInterceptRequest(
                        view: WebView,
                        request: android.webkit.WebResourceRequest,
                    ) = MarajoServidor.responder(contexto, request, http)

                    override fun onPageFinished(view: WebView, url: String) {
                        carregou = true
                        view.evaluateJavascript(ponteAtiva, null)
                        // depois de um recarregamento a ponte é a mesma instância de WebView
                        MarajoWeb.mandaTecla = { nome ->
                            view.post {
                                view.evaluateJavascript(
                                    "window.__marajoTecla && window.__marajoTecla(${JSONObject.quote(nome)})",
                                    null,
                                )
                            }
                        }
                    }

                    override fun onReceivedError(
                        view: WebView,
                        request: android.webkit.WebResourceRequest,
                        error: android.webkit.WebResourceError,
                    ) {
                        if (request.isForMainFrame) cairParaNativo()
                    }
                }
                webChromeClient = WebChromeClient()
                // ponte para a página: voltar ao app nativo (Ajustes › Aplicativo) e
                // abrir o teclado da TV quando um campo de texto é escolhido
                val vista = this
                addJavascriptInterface(object {
                    @android.webkit.JavascriptInterface
                    fun abrirAppNativo() {
                        vista.post {
                            MarajoWeb.mostrarNativo = true
                            atividade?.recreate()
                        }
                    }

                    @android.webkit.JavascriptInterface
                    fun pedirTeclado() {
                        vista.post {
                            vista.requestFocus()
                            val ime = contexto.getSystemService(Context.INPUT_METHOD_SERVICE)
                                as? android.view.inputmethod.InputMethodManager ?: return@post
                            ime.showSoftInput(vista, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT)
                            // o WebView só cria a conexão de texto no quadro seguinte:
                            // insistir uma vez resolve nas TVs mais lentas
                            vista.postDelayed(
                                { ime.showSoftInput(vista, android.view.inputmethod.InputMethodManager.SHOW_IMPLICIT) },
                                300,
                            )
                        }
                    }
                }, "MarajoNativo")
                loadUrl(MarajoServidor.BASE)
                requestFocus()
                web = this
            }
        },
    )

    androidx.compose.runtime.DisposableEffect(Unit) {
        onDispose { MarajoWeb.mandaTecla = null }
    }

    BackHandler {
        val w = web ?: run { atividade?.finish(); return@BackHandler }
        // a página trata Esc como "voltar": se ela não fez nada, sai do app
        w.evaluateJavascript(
            "document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}))"
        ) { resposta ->
            if (resposta == "true" || resposta == "null") atividade?.finish()
        }
    }
}

private fun Context.achaActivity(): Activity? {
    var c: Context? = this
    while (c is ContextWrapper) {
        if (c is Activity) return c
        c = c.baseContext
    }
    return null
}

/** Estado da interface Marajó dentro do app. */
object MarajoWeb {
    /** Servidores já cadastrados, em JSON, injetados na página (ver [MarajoServidor]). */
    @Volatile
    var configInicial: String? = null

    /** Ligado pela tecla Menu: nesta sessão o app mostra a interface nativa. */
    @Volatile
    var mostrarNativo: Boolean = false

    /**
     * Manda uma tecla do controle para a página (`ArrowUp`, `Enter`…).
     * Fica nulo enquanto a interface Marajó não está na tela — ver
     * `MainActivity.dispatchKeyEvent`.
     */
    @Volatile
    var mandaTecla: ((String) -> Unit)? = null
}
