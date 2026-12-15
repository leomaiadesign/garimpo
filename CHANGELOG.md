# Changelog

## 2.3.3 — 2026-12-15
- **Barras de pesquisa reais & auditoria tipográfica (`web/styles.css`, `web/app.js`):**
  - Unificadas todas as 5 barras de pesquisa do app (Mural inicial, Filtro em *Descobrir*, *Buscar & Avaliar*, Filtro em *Histórico* e *Artistas*) com o componente `.search-field`: formato pílula, ícone de lupa à esquerda, destaque de foco, remoção de botões nativos inconsistentes e botão limpar (`×`) consistente.
  - Eliminadas linhas viúvas e palavras solteiras em títulos, subtítulos, cards vazios e modais com `text-wrap: balance` / `pretty`, ajuste de largura máxima no subtítulo da home e `&nbsp;` nos pares finais de palavras.

## 2.3.2 — 2026-12-15
- **Documentação, metadados e organização no GitHub:**
  - Adicionado arquivo `LICENSE` (MIT) para detecção automática no repositório.
  - Reescrito o `README.md` com visão geral clara, lista de recursos, árvore comentada da arquitetura, guia de execução local e informações de privacidade.
  - Atualizados os metadados de `package.json` (`homepage`, `author`, `repository`, `keywords`), as tags Open Graph em `index.html` e a seção **About** do repositório no GitHub (`description`, website e `topics`).

## 2.3.1 — 2026-12-15
- **Correções no mural visual & aba Artistas (`web/storage.js`, `web/onboarding-artists.js`, `src/deezer.js`, `web/app.js`):**
  - Aumentado o limite do Perfil Musical (`MAX_PROFILE_ARTISTS = 60` no lugar de 15), corrigindo o bug em que novos artistas selecionados no mural não recebiam a borda de seleção nem disparavam expansão.
  - Corrigido o botão **Mostrar mais artistas** para anexar novos parecidos sempre no final da grade (e usar também artistas ainda sem ID resolvido como âncora).
  - Adicionada hidratação automática de fotos/IDs para artistas migrados de avaliações antigas ou promovidos por notas (`bootstrap()`, aba **Artistas** e **Explorar no mural**).
  - Removida a duplicação entre *Seu Perfil Musical* e *Promovidos pelas suas notas* na aba **Artistas**, com quebra limpa em até 2 linhas para nomes longos.

## 2.3.0 — 2026-12-15
- **Home de seleção 100% focada & retratos maiores:**
  - Removidos a barra de navegação (`topbar`) e o footer durante a escolha inicial de artistas e o carregamento *"Montando seu garimpo"*, mantendo o foco total na curadoria.
  - Aumentados os retratos dos artistas no mural (`152px` no desktop / `100px` no mobile) com destaque suave e efeito saltado (`cubic-bezier`) no hover e na seleção.
- **Fluidez geral em todo o app (`web/styles.css` + `web/app.js`):**
  - Transições suaves entre abas (`pageEnter`), modais (`modalIn`), notificações (`toastIn`), cartões de álbum e toques táteis em botões, respeitando `prefers-reduced-motion`.
- **Footer fixo com créditos (telas do app):**
  - Rodapé fixo translúcido nas abas principais exibindo versão, **Desenvolvido por Léo Maia**, link para o **GitHub** do projeto (`leomaiadesign/garimpo`) e **Behance** (`behance.net/leomaia_design`).

## 2.2.0 — 2026-12-15
- **Home visual com mural de artistas e expansão inteligente (`web/onboarding-artists.js`):**
  - Nova tela inicial com grade visual de **24 artistas diversos com fotos** e busca instantânea no topo, substituindo o campo vazio anterior.
  - **Expansão automática por gosto:** ao clicar em um artista, o garimpo busca artistas relacionados no catálogo do Deezer e insere novos nomes parecidos com foto logo ao lado no mural, sem piscar imagens nem resetar a rolagem (além de botão **Mostrar mais artistas**).
  - **Barra flutuante de preferências + carregamento real:** mostra avatares dos escolhidos e botão **Salvar preferências**; ao confirmar, exibe a tela de transição *"Montando seu garimpo"* enquanto gera as primeiras descobertas.
  - Em **Artistas**, botão **Explorar no mural** permite reabrir a grade visual já preenchida para ampliar seu perfil.

## 2.1.1 — 2026-12-15
- **Seletor visual de plataformas em grade (`web/music-apps.js` + `web/styles.css`):**
  - Substituídos os cartões cheios de texto técnico e checkboxes por uma grade minimalista de ícones + nomes para **Spotify**, **Apple Music**, **YouTube Music**, **Deezer**, **TIDAL** e **Amazon Music**.
  - Abertura automática entre app instalado no desktop e navegador (ou redirecionamento mobile), sem exigir escolha técnica do usuário.
- **Interface mais enxuta em todas as abas (`web/app.js`):**
  - Removidos selos redundantes (`100% gratuito · sem login`, contadores no cabeçalho de *Descobrir*, badge lateral em *Horizontes*, *Destaque* na faixa 01, linha de ano repetida nos cartões e telemetria de cache/tokens visível sem uso) e textos simplificados em **Configurações**, **Histórico**, **Buscar**, **Artistas** e **Ficha do disco**.

## 2.1.0 — 2026-12-15
- **Sem login do Spotify — 100% agnóstico de streaming (`web/music-apps.js`):**
  - Removido completamente o login OAuth/PKCE do Spotify no app web (inclusive o limite de 5 contas do modo desenvolvedor). Qualquer pessoa abre o link e já monta seu **Perfil Musical** na hora, sem conta.
  - **Seletor "Onde você ouve música?" ao clicar em Ouvir:** na primeira vez em que clicar em **Ouvir**, escolha seu player entre **Spotify**, **Apple Music**, **YouTube Music**, **Deezer**, **TIDAL** e **Amazon Music** (com opção editável em **Configurações → Onde ouvir os discos**).
  - **Abertura local automática no desktop e redirecionamento mobile:** no Mac, Windows e Linux, **Spotify**, **Apple Music**, **Deezer** e **TIDAL** abrem direto no app instalado quando a opção está ativada (`spotify:`, `music://`, `deezer://`, `tidal://`), enquanto **YouTube Music** e **Amazon Music** abrem no navegador; no **iPhone / iPad** e **Android**, os links web redirecionam para o app correspondente.
  - **Migração automática de dados:** suas avaliações antigas (`garimpo:v1:*`) permanecem preservadas no navegador e, caso o Perfil Musical esteja vazio, os artistas mais bem avaliados (7–10) passam a alimentá-lo automaticamente.

## 2.0.0 — 2026-12-15
- **Lançamento compartilhável com amigos (100% gratuito e sem criar conta):**
  - **Perfil Musical salvo:** qualquer pessoa monta seu gosto em 15 segundos buscando artistas favoritos (com foto e autocomplete do catálogo) — fica salvo localmente no navegador e já abre direto nas recomendações personalizadas nas próximas visitas, evoluindo com as notas de 1 a 10 sem depender do limite de contas do Spotify.
  - **Dados iniciais limpos para novos visitantes:** removida a carga pessoal do repositório público (preservando os dados que você já tem salvos no seu navegador + backup JSON).
  - **Detecção automática de dispositivo (`detectDevicePlatform`):** links do Spotify abrem com segurança no navegador no celular (iPhone/Android) e mantêm abertura desktop opcional no Mac/Windows/Linux.
  - **Lore com IA gratuita sob demanda:** aviso claro na Ficha do disco + botão para gerar resumo com IA na hora, com suporte em Configurações ao **Google Gemini (grátis)** e **Groq · Llama 3.3 (grátis)** + links diretos para criar a chave.
  - **Spotify simplificado:** conexão direta em 1 clique para contas autorizadas, tratamento amigável de erro `403` e guia avançado recolhido em Configurações.

## 1.3.0 — 2026-12-15
- **Botão `Desfazer` nas notificações e proteção contra perda em Quero ouvir:** ao remover um álbum de *Quero ouvir*, ignorar, desmarcar avaliação ou excluir do histórico, aparece um botão **`Desfazer`** por 7,5s para restaurar na hora. Na Ficha do disco, o botão agora deixa explícito **`Remover de Quero ouvir`**.
- **Barra de progressão nas prévias de 30s:** a faixa em reprodução na Ficha do disco agora mostra barra de progresso em tempo real, cronômetro (`0:XX / 0:30`) e permite clicar na linha para avançar/voltar.

## 1.2.2 — 2026-12-14
- Corrigida a reprodução das prévias de 30s do Deezer (`Não foi possível reproduzir a prévia de áudio`): links assinados que expiram após 15 minutos no cache agora são detectados e renovados automaticamente ao abrir a ficha do disco e com nova tentativa automática no clique do play.

## 1.2.1 — 2026-12-14
- Adicionado o botão **Ignorar** nas linhas de **Quero ouvir** (na aba Histórico) e no rodapé da janela **Ficha do disco**, permitindo dispensar álbuns que você não gostou direto para **Ignorados**.

## 1.2.0 — 2026-12-14
- **Tela inicial fullscreen (desconectado):** entrada limpa focada na busca por artista ou gênero, com botões **Garimpar pela busca**, **Conectar Spotify** e sugestões rápidas — sem banner preto nem barras extras antes da primeira busca.
- **Cartões e linhas do Histórico clicáveis:** clicar em qualquer álbum (ou item do Histórico) abre a Ficha do disco com fallback automático caso falte ID do catálogo.
- **Curadoria Top 3 nas prévias:** a ficha do disco agora destaca as **3 músicas mais curtidas do álbum** (`pickCuratedTopTracks`) ranqueadas por popularidade, com prévias de 30s.
- **Horizontes expandido (14 territórios):** adicionados **Indie Europeu**, **Dub & Reggae**, **Neoclássico / Piano** e **Pós-Punk / New Wave** para preencher melhor a grade e ampliar buscas por gênero.
- **Acabamento e clareza:** topo unificado quando conectado (sem botão duplicado de Configurações), passo a passo completo do Redirect URI em Configurações, setas de `<select>` com espaçamento corrigido e remoção de rótulos redundantes (como `7–10` / `1–4`) no Histórico e em Artistas.

## 1.1.0 — 2026-12-14
- **Novo modal guiado de conexão Spotify (PKCE):** exibe a Redirect URI exata (`https://leomaiadesign.github.io/garimpo/`), link direto para o Spotify Developer Dashboard, normalização de `/index.html` e fallback de PKCE em `localStorage` para evitar erros de configuração e perda de sessão.
- **Lista Quero ouvir (salvos):** novo botão **Salvar / Salvo** nos cartões de álbum e na ficha do disco, além do filtro **Quero ouvir** e cartões de estatística clicáveis na aba **Histórico**.
- Ajustado o contraste dos botões dentro do banner escuro na tela inicial.

## 1.0.0 — 2026-12-14
- **Migração para Web App no GitHub Pages** (`index.html` + `web/`), mantendo 100% da engine compartilhada com a CLI.
- Novo visual editorial claro e objetivo seguindo `DESIGN.md` (escala zinc com bordas hairline, cards 36px sem sombras, tipografia DM Sans e acentos pontuais em `#ff5a00` Ember), além de modal escuro contemplativo (`#18181b`) para avaliação de 1 a 10 e prévias de áudio de 30s na ficha do disco.
- Migração automática dos dados pessoais salvos (54 álbuns do histórico, notas, contadores de uso de IA e Client ID público) para `localStorage`, com suporte a exportação/importação de backup JSON.

## 0.8.0 — 2026-12-03
- Novo sistema de **rotação diária de novidades + limite de 5x por dia** (`impressions.json`): cada nova busca prioriza álbuns inéditos no dia, envia discos recém-exibidos para o fim da fila e bloqueia qualquer disco que já tenha aparecido 5 vezes no mesmo dia.
- **Reset automático à meia-noite:** no dia seguinte, os contadores zeram automaticamente e álbuns não ouvidos podem voltar a ser sugeridos.
- Ampliado o pool de artistas e álbuns avaliados em **Essenciais**, **Lançamentos**, **Lado B** e **Horizontes** para manter descobertas frescas em múltiplas buscas no mesmo dia, com contador de rotação visível em `L → Conta` e `garimpo status`.

## 0.7.0 — 2026-12-03
- Nova ferramenta **Buscar & Avaliar** (`6. Buscar/Avaliar` no menu, tecla `/` no menu ou `garimpo avaliar "nome do álbum"`): busque qualquer álbum/EP que você ouviu fora do app, abra a tela cheia de avaliação (1 a 10) e alimente seu perfil musical na hora.
- Suporte completo a digitação interativa na busca (incluindo letras maiúsculas, acentos, `j`/`k` e colar texto) + abertura direta do resultado no app do Spotify (`O`).

## 0.6.0 — 2026-12-03
- Nova **tela cheia de avaliação (1 a 10)** ao marcar um álbum como ouvido (`V` ou `Espaço`, e tecla `A` no Histórico), com navegação pelas setas `←→` (ou teclas `1–9` e `0` para `10`), barra visual dinâmica, frases de reflexão e resumo em tempo real do impacto no perfil.
- **Perfil musical evolutivo:** notas **7 a 10** promovem o artista como semente ativa nas próximas buscas (inclusive descobertas vindas do modo Horizontes); notas **5 a 6** ficam neutras no histórico; notas **1 a 4** aplicam sinal negativo evitando novos discos daquele artista.
- Histórico (`7. Histórico`) e tela de Conta (`L`) agora exibem as notas, tags `perfil` / `evitado` e resumo do perfil aprendido pelo `garimpo`.

## 0.5.0 — 2026-12-03
- Álbuns e artistas agora abrem diretamente no **app nativo do Spotify no Mac** via URI `spotify:` (`open -a Spotify`), com fallback automático para o navegador se o app não estiver instalado.
- Adicionado contador local de consumo de tokens da API do Gemini (`Consumo IA`), exibido em `L → Conta` e no `garimpo status`.

## 0.4.1 — 2026-12-03
- Corrigida a geração de lore com Gemini IA para usar `gemini-3.5-flash-lite` (compatível com o plano gratuito do Google AI Studio, sem esbarrar no `429` do `google_search`), ancorada nos dados reais da Wikipedia + Deezer.
- Aprimorado o prompt da lore para focar no **significado, mensagem, fase do artista e atmosfera sonora** de cada álbum.
- Corrigido o cache para nunca gravar fallbacks sob a chave de IA, e adicionada validação ao vivo da chave ao configurar `garimpo gemini`.

## 0.4.0 — 2026-12-03
- Novo modo **`Horizontes`** (`5. Horizontes` no menu ou `garimpo horizontes`): analisa seus gêneros mais ouvidos (incluindo inferência via catálogo quando o Spotify omite gêneros) e recomenda álbuns marcantes de **mundos sonoros opostos** ao seu perfil habitual.
- Adicionados 10 territórios sonoros/emocionais (Nova Cena Latina & Raiz Poética, MPB & Psicodelia, Jazz Noturno, Trip-Hop & Dream Pop, Art Rock & Folk, Eletrônica Emocional, City Pop & Indie Asiático, Afrobeat & Desert Blues, Soul Profundo e Jazz Rap).
- Seletor interativo de territórios/sensações dentro do modo Horizontes (tecla `T`), sorteio rápido (`R`) e integração com a lore do disco.

## 0.3.0 — 2026-12-03
- Adicionada **Lore do disco** sob demanda para cada álbum selecionado (Wikipedia PT/EN com validação rigorosa + perfil factual do projeto com gravadora, participações/feats e faixas destaque do Deezer, com cache local de 30 dias).
- Nova tela **Ficha do disco** (aperte `I` em qualquer álbum) mostrando a lore completa, participações, faixas para começar e conexão com seu gosto, além do preview de 2–3 linhas direto no painel de resultados.
- Suporte opcional à **Lore com Gemini IA** (`gemini-3.8-flash` + Google Search grounding via Interactions API), configurável em `L → G` ou `garimpo gemini`, e flag `--lore` para modo `--plain`/`--json`.

## 0.2.0 — 2026-12-03
- Nova interface interativa de terminal (TUI) inspirada no `mole.fit`: banner ASCII verde, menu com navegação por setas `↑↓` e atalhos de uma tecla no rodapé (`Enter`, `P`, `D`, `L`, `Q`).
- Navegador interativo de álbuns com painel de detalhes ao vivo, abas de filtro (`Tab`), abertura direta no Spotify (`Enter`), marcação instantânea como ouvido (`V`) ou ignorado (`X`) e atualização (`R`).
- Telas interativas para **Meus artistas** (com opção `G` para garimpar focado em um artista específico), **Histórico** e **Conta**, mantendo `--plain` e `--json` para uso clássico.

## 0.1.1 — 2026-12-03
- Adicionado retry automático com backoff para erros temporários `5xx` (como `503: Turnstile Unavailable`) da API do Spotify.
- Melhorado o pós-login para não exibir erro quando o token já foi salvo e o Spotify oscila momentaneamente na leitura inicial do perfil.
- Tela inicial sem login agora oferece iniciar o `garimpo login` diretamente no prompt interativo.

## 0.1.0 — 2026-12-03
- Versão inicial do **garimpo**, CLI de descoberta de novos álbuns conectado à conta do Spotify (OAuth 2.0 + PKCE).
- Implementados os 3 modos de descoberta: **Essenciais** (cruzando artistas parecidos), **Lançamentos** (novidades dos seus artistas e similares) e **Lado B** (descobertas menos óbvias em 2º grau e joias raras).
- Suporte a cache local com TTL, filtragem de álbuns ao vivo/compilações/já salvos, marcação de álbuns vistos e modo `--artists` para testes rápidos sem login.
