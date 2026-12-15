# garimpo

Aplicação web (GitHub Pages) e CLI para descobrir **novos álbuns inteiros** a partir do seu gosto musical — **100% gratuita, sem precisar criar conta**.

**Acesse online:** https://leomaiadesign.github.io/garimpo/

## Recursos

- **Perfil Musical salvo em segundos (para todos):** adicione seus artistas favoritos na tela inicial (ou em **Artistas**) com busca instantânea — fica salvo no seu navegador e já abre direto em recomendações personalizadas (`Tudo`, `Essenciais`, `Lançamentos`, `Lado B`). Funciona independente de streaming (Spotify, Apple Music, YouTube Music, Deezer) e sem limite de usuários.
- **Horizontes:** detecta seus gêneros habituais e recomenda álbuns marcantes de **14 mundos sonoros opostos** (Cena Latina, MPB & Psicodelia, Jazz Noturno, Dream Pop/Trip-Hop, Art Rock/Folk, Eletrônica Emocional, Japão & Ásia, África & Saara, Soul Profundo, Jazz Rap, Indie Europeu, Dub & Reggae, Neoclássico/Piano e Pós-Punk/New Wave).
- **Buscar & Avaliar (1–10):** pesquise qualquer álbum ou EP ouvido fora do app, dê nota de 1 a 10 (notas altas entram no seu perfil musical e notas baixas aplicam sinal negativo).
- **Quero ouvir (salvos no Histórico):** salve discos que despertaram interesse para ouvir depois e gerencie tudo direto no filtro **Quero ouvir** em **Histórico**, com botão **Ignorar** e **Desfazer** caso remova por engano.
- **Lore do disco + Top 3 prévias de 30s:** resumo automático via Wikipedia PT/EN + catálogo (ou aprofunde sob demanda com **Google Gemini grátis** / **Groq Llama 3.3 grátis** usando sua própria chave no `localStorage`), além das 3 faixas mais curtidas com barra de progressão ao vivo.
- **Rotação diária anti-repetição:** cada nova busca prioriza álbuns inéditos no dia e limita qualquer álbum a no máximo **5 aparições por dia**, resetando no dia seguinte.

## Conectar sua conta do Spotify (opcional)

O site já funciona 100% sem login pelo **Perfil Musical**. Caso queira puxar seus top artistas direto do Spotify:
- No modo gratuito do Spotify (*Personal Tier*), cada Client ID permite até **5 contas autorizadas** em **User Management** no [Spotify Developer Dashboard](https://developer.spotify.com/dashboard).
- Em **Settings → Redirect URIs**, cadastre `https://leomaiadesign.github.io/garimpo/`.

## Uso local (Web ou CLI)

- **Preview web local:**
  ```bash
  python3 -m http.server 4173
  # abra http://127.0.0.1:4173/
  ```
- **Testes:**
  ```bash
  npm test
  ```
- **CLI no terminal:**
  ```bash
  node ./bin/garimpo.js
  ```
