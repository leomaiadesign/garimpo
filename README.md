# garimpo

Aplicação web (GitHub Pages) e CLI para descobrir **novos álbuns inteiros** a partir dos artistas que você mais escuta no Spotify.

**Acesse online:** https://leomaiadesign.github.io/garimpo/

## Recursos

- **Descobrir (`Tudo`, `Essenciais`, `Lançamentos`, `Lado B`):** cruza seus favoritos no Spotify (via OAuth 2.0 + PKCE direto no navegador) ou uma busca rápida por artista/gênero, removendo ao vivo, coletâneas, duplicatas e discos já salvos/marcados.
- **Horizontes:** detecta seus gêneros habituais e recomenda álbuns marcantes de **14 mundos sonoros opostos** (Cena Latina, MPB & Psicodelia, Jazz Noturno, Dream Pop/Trip-Hop, Art Rock/Folk, Eletrônica Emocional, Japão & Ásia, África & Saara, Soul Profundo, Jazz Rap, Indie Europeu, Dub & Reggae, Neoclássico/Piano e Pós-Punk/New Wave).
- **Buscar & Avaliar (1–10):** pesquise qualquer álbum ou EP ouvido fora do app, dê nota de 1 a 10 (notas altas entram no seu perfil musical e notas baixas aplicam sinal negativo).
- **Quero ouvir (salvos no Histórico):** salve discos que despertaram interesse para ouvir depois e gerencie tudo direto no filtro **Quero ouvir** em **Histórico**, com acesso rápido à Lore e avaliação quando terminar de ouvir.
- **Lore do disco + Top 3 prévias de 30s:** resumo do significado, atmosfera e história do projeto (Wikipedia PT/EN + catálogo, ou **Gemini IA** opcional com chave salva apenas no `localStorage`), além das 3 faixas mais curtidas do álbum.
- **Rotação diária anti-repetição:** cada nova busca prioriza álbuns inéditos no dia e limita qualquer álbum a no máximo **5 aparições por dia**, resetando no dia seguinte.

## Conectar sua conta do Spotify no site

1. Acesse [Spotify Developer Dashboard](https://developer.spotify.com/dashboard) e abra seu app `garimpo`.
2. Em **Settings → Redirect URIs**, adicione exatamente (clique em **Add** e depois em **Save**):
   ```
   https://leomaiadesign.github.io/garimpo/
   ```
3. Clique em **Conectar Spotify** no topo do site e confirme a autorização.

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
