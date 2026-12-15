# garimpo

Aplicação web e CLI para descobrir **novos álbuns inteiros** fora do piloto automático dos algoritmos — **100% gratuita, sem login e rodando direto no navegador**.

[![Acessar app](https://img.shields.io/badge/Acessar_app-GitHub_Pages-09090b?style=flat-square)](https://leomaiadesign.github.io/garimpo/)
[![Vibe Coding](https://img.shields.io/badge/feito_com-vibe_coding-18181b?style=flat-square)](#sobre-o-projeto)
[![Versão](https://img.shields.io/badge/versão-2.3.3-ff5a00?style=flat-square)](./CHANGELOG.md)
[![Licença MIT](https://img.shields.io/badge/licença-MIT-52525b?style=flat-square)](./LICENSE)
[![Zero dependências](https://img.shields.io/badge/dependências-0-ececee?style=flat-square)](#como-rodar-localmente)

**Acesse online:** https://leomaiadesign.github.io/garimpo/

---

## Sobre o projeto

O **garimpo** nasceu para quem quer ouvir discos do começo ao fim em vez de depender só de playlists automáticas. Em vez de exigir criação de conta ou conexão OAuth com plataformas fechadas, você monta seu **Perfil Musical** escolhendo artistas diretamente em um mural visual. A partir disso, o motor cruza conexões do catálogo do Deezer, evita repetições no mesmo dia e entrega recomendações organizadas por afinidade, lançamentos e achados fora da bolha.

Todo o projeto roda com JavaScript moderno (**ES Modules puros**, sem frameworks e sem etapa de build), com uma versão completa para navegador no GitHub Pages e uma CLI/TUI para terminal em Node.js.

> [!NOTE]
> **Projeto de vibe coding:** sou designer, não programador — o **garimpo** foi criado e iterado com apoio de IA como um projeto pessoal para descobrir e ouvir álbuns inteiros. Ideias, feedbacks e melhorias no código são bem-vindos.

## Recursos

- **Mural visual com expansão inteligente:** escolha seus primeiros artistas em uma grade por foto (com 24 nomes diversos + busca instantânea). A cada escolha, o app sugere novos artistas parecidos logo ao lado para expandir o gosto naturalmente.
- **Descobrir (`Tudo`, `Essenciais`, `Lançamentos`, `Lado B`):** separa clássicos essenciais dos artistas relacionados, discos recentes dentro da janela escolhida e descobertas menos óbvias em 2º grau, com **rotação diária** limitada a no máximo **5 aparições por dia**.
- **Novos Horizontes (14 territórios):** mapeia os gêneros que você já ouve e recomenda álbuns marcantes de mundos opostos — *Cena Latina*, *MPB & Psicodelia*, *Jazz Noturno*, *Dream Pop / Trip-Hop*, *Art Rock / Folk*, *Eletrônica Emocional*, *Japão & Ásia*, *África & Saara*, *Soul Profundo*, *Jazz Rap*, *Indie Europeu*, *Dub & Reggae*, *Neoclássico / Piano* e *Pós-Punk / New Wave*.
- **Ficha do disco + Lore + Top 3 prévias de 30s:** exibe capa, duração, faixas, resumo contextual via Wikipedia PT/EN e catálogo, barra opcional de resumo por IA gratuita (**Google Gemini** ou **Groq · Llama 3.3**) e as 3 faixas mais curtidas com player de 30s e barra de progresso interativa.
- **Seletor de player (6 plataformas):** no primeiro clique em **Ouvir**, escolha entre **Spotify**, **Apple Music**, **YouTube Music**, **Deezer**, **TIDAL** ou **Amazon Music**. O app decide automaticamente se abre no aplicativo desktop instalado (`spotify:`, `music://`, `deezer://`, `tidal://`), no navegador ou via redirecionamento no celular.
- **Quero ouvir, Histórico e Avaliações de 1 a 10:** pesquise discos que você já ouviu fora do app, dê notas de `1` a `10` (notas altas promovem o artista no perfil; notas baixas reduzem a presença), salve discos em *Quero ouvir*, ignore os que não interessam e restaure remoções acidentais com **Desfazer**.

## Estrutura do projeto

Projeto construído em **ES Modules puros** (`"type": "module"`), sem dependências externas, sem bundler e sem servidor backend:

```text
garimpo/
├── index.html                 # Entrada da aplicação web (GitHub Pages) + meta tags Open Graph
├── package.json               # Manifesto do projeto, scripts (start / test) e binário CLI
├── LICENSE                    # Licença MIT
├── CHANGELOG.md               # Histórico de versões e entregas
├── README.md                  # Documentação do projeto
│
├── web/                       # Camada web (client-side puro no navegador)
│   ├── app.js                 # Interface, roteamento de abas, modais, mural e áudio
│   ├── styles.css             # Sistema visual, tokens, animações e responsividade
│   ├── onboarding-artists.js  # Grade inicial de artistas e mesclagem sem duplicatas
│   ├── music-apps.js          # Roteamento para 6 players + detecção de dispositivo
│   ├── deezer-web.js          # Cliente JSONP para consultas públicas no catálogo Deezer
│   ├── lore-web.js            # Lore via Wikipedia/catálogo + suporte opcional a Gemini e Groq
│   ├── storage.js             # Persistência local (localStorage), rotação diária e backup JSON
│   ├── seed-data.js           # Estrutura inicial limpa para novos visitantes
│   └── version.js             # Versão exibida na interface sincronizada com package.json
│
├── src/                       # Núcleo compartilhado de descoberta + motor CLI/TUI
│   ├── discovery.js           # Grafo de gosto, pontuação e modos Essenciais / Lançamentos / Lado B
│   ├── horizons.js            # 14 territórios musicais e descoberta de gêneros opostos
│   ├── profile.js             # Pesos de avaliações (1–10) e rotação diária anti-repetição
│   ├── filters.js             # Normalização de texto e filtragem de edições/singles/compilações
│   ├── deezer.js              # Cliente Deezer API com fila de concorrência, cache e curadoria Top 3
│   ├── lore.js                # Extração de lore e formatação para terminal
│   ├── tui.js / cli.js        # Interface interativa no terminal e comandos CLI
│   ├── spotify.js / config.js / format.js / version.js
│
├── bin/
│   └── garimpo.js             # Executável da CLI (`garimpo`)
│
└── test/
    └── garimpo.test.js        # Suíte com 35 testes automatizados (`node --test`)
```

## Como rodar localmente

Requer apenas **Node.js `>= 20.0.0`** (para testes ou CLI) ou qualquer servidor HTTP estático para o app web:

```bash
# Clonar o repositório
git clone https://github.com/leomaiadesign/garimpo.git
cd garimpo

# Preview local da versão web (sem precisar instalar pacotes)
python3 -m http.server 4173
# Abra http://127.0.0.1:4173/

# Rodar todos os testes automatizados
npm test

# Usar a versão de terminal (CLI / TUI)
node ./bin/garimpo.js
```

## Privacidade e dados

- **Zero backend e zero rastreamento:** tudo roda no navegador (GitHub Pages estático).
- **Seus dados são só seus:** Perfil Musical, histórico, notas, lista *Quero ouvir* e preferências de player ficam salvos localmente no `localStorage` (`garimpo:v1:*`), com opção de exportar e importar backup em JSON em **Configurações**.
- **IA 100% opcional:** se você conectar uma chave gratuita do Gemini ou Groq em **Configurações**, ela fica armazenada apenas no seu navegador e enviada direto para a API do provedor escolhido.

## Autor e licença

Criado por **Léo Maia** (designer) — [Behance](https://www.behance.net/leomaia_design) · [GitHub](https://github.com/leomaiadesign).

Distribuído sob a licença [MIT](./LICENSE).
