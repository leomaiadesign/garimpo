# garimpo

Aplicação web (GitHub Pages) e CLI para descobrir **novos álbuns inteiros** a partir do seu gosto musical — **100% gratuita, sem precisar criar conta**.

**Acesse online:** https://leomaiadesign.github.io/garimpo/

## Recursos

- **Mural visual de artistas + expansão automática:** na primeira visita, escolha artistas clicando nas fotos (com 24 nomes diversos + busca no topo); a cada escolha, novos artistas parecidos aparecem automaticamente logo ao lado para enriquecer o seu **Perfil Musical**, seguido de uma tela de preparo das primeiras recomendações (`Tudo`, `Essenciais`, `Lançamentos`, `Lado B`).
- **Escolha onde ouvir (6 apps suportados):** ao clicar em **Ouvir** pela primeira vez (ou em **Configurações**), escolha entre **Spotify**, **Apple Music**, **YouTube Music**, **Deezer**, **TIDAL** ou **Amazon Music**. No Mac/Windows/Linux, apps com suporte abrem direto no programa instalado (ou via navegador quando preferir).
- **Horizontes:** detecta seus gêneros habituais e recomenda álbuns marcantes de **14 mundos sonoros opostos** (Cena Latina, MPB & Psicodelia, Jazz Noturno, Dream Pop/Trip-Hop, Art Rock/Folk, Eletrônica Emocional, Japão & Ásia, África & Saara, Soul Profundo, Jazz Rap, Indie Europeu, Dub & Reggae, Neoclássico/Piano e Pós-Punk/New Wave).
- **Buscar & Avaliar (1–10):** pesquise qualquer álbum ou EP ouvido fora do app, dê nota de 1 a 10 (notas altas entram no seu perfil musical e notas baixas aplicam sinal negativo).
- **Quero ouvir (salvos no Histórico):** salve discos que despertaram interesse para ouvir depois e gerencie tudo direto no filtro **Quero ouvir** em **Histórico**, com botão **Ignorar** e **Desfazer** caso remova por engano.
- **Lore do disco + Top 3 prévias de 30s:** resumo automático via Wikipedia PT/EN + catálogo (ou aprofunde sob demanda com **Google Gemini grátis** / **Groq Llama 3.3 grátis** usando sua própria chave no `localStorage`), além das 3 faixas mais curtidas com barra de progressão ao vivo.
- **Rotação diária anti-repetição:** cada nova busca prioriza álbuns inéditos no dia e limita qualquer álbum a no máximo **5 aparições por dia**, resetando no dia seguinte.

## Compartilhar com amigos

Basta enviar o link `https://leomaiadesign.github.io/garimpo/` — **não requer criação de conta nem autorização prévia**. Cada pessoa salva seu próprio perfil, player de música e histórico localmente no navegador (com exportar/importar JSON em **Configurações**).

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
