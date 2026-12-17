# Marajó TV

Player de IPTV para Android TV, feito a partir do [OwnTV](https://github.com/ahXN00/OwnTV) (GPLv3).
Projeto **separado** do MunizFlix — nada do app antigo é alterado por este repositório.

## O que foi mudado em relação ao OwnTV

| Item | Antes | Agora |
|---|---|---|
| Nome do app | OwnTV | **Marajó TV** (`app/src/main/res/values/strings.xml`) |
| Pacote | `tv.own.owntv` | **`br.com.marajotv`** (`app/build.gradle.kts`) |
| Namespace Kotlin | `tv.own.owntv` | mantido — é só o R gerado, não aparece ao usuário |

O pacote diferente é de propósito: o Marajó TV instala **lado a lado** com o MunizFlix
(`br.com.munizflix.tv`) na mesma TV, sem substituir nem apagar dados de ninguém.

## Base: tag `v5.2.2`, não o `master`

O `master` do OwnTV está **na frente** do `core` publicado no Maven dele: o autor desenvolve
apontando para o código local do core (`owntv.corePath`), e o `master` referencia classes
(`SkipSegmentController`, `DownloadDestination`…) que ainda não existem no artefato `1.0.72`.
Compilar o `master` de fora dá centenas de "Unresolved reference".

Por isso este projeto parte da tag **`v5.2.2`** (a última release estável), que fixa o core em
`1.0.71` — a versão publicada que combina com o código daquele ponto. Para atualizar no futuro:
esperar uma release nova e repetir o rebrand sobre a tag dela.

## Como colocar os servidores

No app: **Fontes → adicionar**. Aceita:

- **Xtream Codes** — endereço, usuário e senha
- **M3U** — link ou arquivo local
- **Stalker / Ministra** — portal e MAC

Dá para cadastrar várias listas ao mesmo tempo.

## Login por código (M0000) — ainda não ligado

O cliente do painel Supabase já está escrito e testado em `extras/marajo-login/MarajoAccess.kt.txt`,
**fora do build** de propósito. Ele lê o código (`device_activate`), prende ao aparelho e devolve o
servidor do cliente. Para ligar depois: mover o arquivo para `app/src/main/java/tv/own/owntv/marajotv/`,
remover o sufixo `.txt` e chamar a tela de acesso antes do `OwnTVShell` em `MainActivity.kt`.

## Build

```powershell
cd C:\Users\muniz\Desktop\MarajoTV
$env:ANDROID_HOME="$env:LOCALAPPDATA\Android\Sdk"
.\gradlew :app:assembleStandardDebug
```

O APK sai em `app/build/outputs/apk/standard/debug/`.

Requisitos: JDK 21+ (o Gradle baixa o toolchain 25 sozinho), Android SDK com a plataforma 37
(baixada automaticamente na primeira build).

## Interface Marajó (a tela do app)

Desde a v0.3.0 o app abre na **mesma interface da versão web**, dentro de um WebView:
`MarajoWebScreen` carrega `http://127.0.0.1:8642/`, endereço que só existe dentro do app.
`MarajoServidor` responde cada pedido com os arquivos de `app/src/main/assets/marajo/` e faz
as chamadas de verdade pelo OkHttp do app (proxy do painel, HLS reescrito, ESPN), no lugar
do `serve.py` da versão web.

- **Fonte da verdade:** `C:\Users\muniz\Desktop\OTT-ANALISE\preview\web` (`index.html`,
  `app.css`, `app.js`). Depois de mexer lá, copie os três para `app/src/main/assets/marajo/`
  e troque o `<script src="hls.min.js">` (a página no navegador usa a CDN).
- **Servidores:** `MarajoFontes` lê as fontes já cadastradas no app e injeta como
  `window.__MARAJO_CFG__` na primeira abertura — não é preciso digitar de novo.
- **Controle remoto:** setas movem o foco (o item marcado ganha um aro claro), **OK** clica.
  A tela de servidores navega pela ordem dos campos, não pela posição na tela; nela o **OK**
  abre o teclado do Android e o **Voltar** fecha o teclado. As teclas vão para a página por
  **dois caminhos**: o próprio WebView e a ponte `MarajoWeb.mandaTecla` (chamada em
  `MainActivity.dispatchKeyEvent`), porque em algumas TVs o WebView não entrega as setas.
  Com a ponte ativa, `window.__marajoPonte` faz a página ignorar o keydown nativo, então a
  mesma tecla nunca conta duas vezes.
- **Voltar para o app nativo:** tecla **Menu** do controle, ou Ajustes → Aplicativo →
  "abrir app nativo". O nativo toca MKV e tem guia/gravação; a escolha vale para a sessão.
- **Rede de segurança:** se a página não carregar em 15 s (ou der erro no frame principal),
  o app volta sozinho para a interface nativa, em vez de ficar num quadro preto.

## Instalar na TV

Cada tag `v*` publica **um arquivo só**, `MarajoTV.apk` (~57 MB), que serve em TV, Fire TV,
TV box e celular ARM. O link fixo é:

```
https://github.com/tenmuniz/marajo-tv/releases/latest/download/MarajoTV.apk
```

Se aparecer **"O aplicativo não foi instalado"**, na ordem em que costuma acontecer:

1. **Arquivo errado.** Até a v0.3.0 a release tinha três arquivos e um deles era o
   `MarajoTV-x86_64-…apk` (42 MB, só para emulador): numa TV ARM o instalador recusa com
   essa mensagem genérica. O certo tem ~57 MB. Desde a v0.3.1 só existe o certo.
2. **Assinatura.** Instalador de TV antigo recusa APK sem assinatura v1 (JAR). O AGP deixa
   o v1 de fora com `minSdk 24+`; o release agora força v1 + v2 + v3
   (`enableV1Signing`/`V2`/`V3` em `app/build.gradle.kts`). Confira com:
   `apksigner verify -v MarajoTV.apk`.
3. **Sobra de instalação anterior.** Configurações → Aplicativos → Marajó TV → desinstalar,
   e instalar de novo com o Play Protect / "instalar apps desconhecidos" liberado.

Para ver o erro de verdade, com o PC na mesma rede e a depuração ligada na TV:

```powershell
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" connect 192.168.0.10:5555
& "$env:LOCALAPPDATA\Android\Sdk\platform-tools\adb.exe" install -r MarajoTV.apk
```

O `adb install` imprime o motivo exato (`INSTALL_FAILED_...`) em vez da mensagem genérica.

## Layout

Ver [MANUAL-LAYOUT.md](MANUAL-LAYOUT.md).

## Licença

GPLv3, herdada do OwnTV. Qualquer APK distribuído a partir deste código precisa continuar GPLv3
com o código-fonte disponível.
