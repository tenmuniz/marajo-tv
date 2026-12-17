# Manual do layout — Marajó TV

O visual é **Kotlin (Jetpack Compose for TV)**. Não existe HTML/CSS para editar: cada tela é uma
função que desenha a lista, os painéis e o player. Abaixo, o que cada arquivo controla e o custo
real de mexer.

## Antes de encostar no código: o que já é ajustável pelo controle

No app, em **Ajustes**:

- **Cor de destaque** — teal, azul, violeta, verde, âmbar ou uma cor sua
- **Tema** claro / escuro / seguir a TV
- **Tamanho da fonte** da interface e dos popups
- **Largura dos painéis** por seção, e o **layout de Filmes/Séries**: três painéis ou **Cinematic**
  (a arte do título em tela cheia atrás de toda a tela)
- **Ordem das fileiras** da Home, por perfil
- **Esconder categorias**, renomear, combinar
- **Vidro** (glass) com opacidade ajustável, fundo da tela

Muita coisa que parece “mudança de layout” já está aqui, sem compilar nada.

## Arquivos, por assunto

| O que muda | Arquivo | Tamanho | Custo |
|---|---|---|---|
| Nome do app | `app/src/main/res/values/strings.xml` | 5 linhas | trivial |
| Pacote / versão | `app/build.gradle.kts` | — | trivial |
| Cor de destaque padrão | `features/shell/ShellViewModel.kt:157` (`AccentColor.TEAL`) | 1 linha | fácil |
| Cores, vidro, texturas | `ui/theme/OwnTVColors.kt`, `Color.kt`, `StageTokens.kt`, `Glass.kt`, `GradientTextures.kt` | ~800 linhas | fácil |
| Tipografia | `ui/theme/Type.kt` | ~60 linhas | fácil |
| Ícone e logo | `extras/brand/app-icons/`, `extras/brand/app-logos/` | imagens | médio |
| Tela inicial | `features/home/HomeScreen.kt` | 1.635 linhas | médio |
| Grade de filmes | `features/movies/MoviesScreen.kt` | 1.240 linhas | médio |
| Séries e episódios | `features/series/SeriesScreen.kt` | 2.026 linhas | médio |
| Ao vivo (lista + preview) | `features/live/LiveScreen.kt` + `LiveStage.kt` | 2.277 linhas | médio |
| Guia de programação (EPG) | `features/epg/ProgrammeDayPage.kt`, `EpgScreen.kt` | ~1.500 linhas | médio |
| Menu lateral e navegação | `features/shell/OwnTVShell.kt` + `components/StageRail.kt` | 2.915 linhas | médio |
| Player | `player/` | ~5.000 linhas | difícil |
| Ajustes | `features/shell/components/SettingsScreen.kt` | 2.873 linhas | difícil |

## Receitas rápidas

**Trocar a cor do app inteiro de vez (sem o cliente poder mudar):**
`SharedPreferences` do perfil → ou fixar o padrão em `ShellViewModel.kt:157`.

**Deixar a Home com a sua cara:** `HomeScreen.kt` — as fileiras são montadas por uma lista de
seções; a ordem e quais aparecem já é configurável pelo banco (`SettingsRepository`). Para mudar
o *desenho* (por exemplo, hero menor, ou pôsteres em vez de thumbs 16:9), é ali.

**Tirar uma seção do menu:** `features/shell/` — a lista de seções visíveis já vem de
`visibleSections` (`ShellViewModel`), então dá para esconder sem apagar código.

**Trocar o ícone:** substituir os PNGs em `extras/brand/app-icons/` mantendo os nomes, e o
`ic_launcher` em `app/src/main/res/` se for o caso.

## Regra prática

- Cor, fonte, espaçamento, mostrar/esconder → **minutos**
- Redesenhar uma tela (Home, grade, ao vivo) → **horas a um dia**
- Mexer no player ou no motor de sincronização → **evitar** (é a parte mais sensível e já funciona)
