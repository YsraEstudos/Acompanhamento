# KM Acompanhamento

Userscript para Klassmatt que mostra o KM Acompanhamento inline na pagina do item.

## Instalar e testar

Versao atual: `1.0.25`.

Use este link para instalar ou atualizar o script no Tampermonkey:

- https://ysraestudos.github.io/Acompanhamento/sin-inline.user.js

Instale uma vez. Depois disso, o Tampermonkey passa a checar atualizacoes automaticamente.
Depois da instalacao, as checagens de update usam a metadata publicada em `sin-inline.meta.js` e baixam a versao nova do release versionado correspondente.

Se voce estiver no Chrome e o script nao aparecer na pagina, faca este ajuste no navegador:

1. Abra `chrome://extensions/`
2. Abra os detalhes do `Tampermonkey`
3. Ative `Allow User Scripts`
4. Feche o Chrome completamente e abra de novo
5. Volte ao item do Klassmatt e recarregue a pagina

Se a versao instalada no Tampermonkey nao for `1.0.25`, atualize o userscript pelo link acima.

## UNSPSC rapido

Na aba `Classificacoes`, o script adiciona um campo `Codigo rapido` acima do campo UNSPSC nativo.

- Digite ou cole os 8 digitos do codigo UNSPSC.
- Ao completar o codigo, o script pesquisa e seleciona a correspondencia exata usando o fluxo nativo do Klassmatt.
- UNSPSC, Segmento, Familia, Classe e Mercadoria sao atualizados pelo proprio sistema.
- A lupa original continua disponivel caso a pesquisa automatica falhe.
- Se a tela ja possuir o campo nativo `Codigo UNSPSC`, o campo rapido nao e exibido.
- O recurso nao clica em `Salvar`, `Prosseguir` ou `Reavaliar`.
- Uma consulta interrompida só pode ser retomada no mesmo item e por um prazo curto; registros sem identificação ou expirados são descartados. Quando o item não pode ser identificado, use a lupa nativa.

## Fiscal / NCM

Na aba `Fiscal`, o script adiciona duas automacoes:

- Ao terminar de digitar um NCM valido de 8 digitos (ou ao confirmar/alterar o campo e sair dele), o script clica uma unica vez na aba nativa `Fiscal` (`#lbutSelMenu`). O ultimo NCM processado fica guardado em `sessionStorage` por item, evitando loop em postbacks e recarregamentos. Se o NCM mudar, o clique acontece de novo para o novo codigo.
- Quando o campo nativo `Classificacao` (`#txtDescricaNCM`) esta visivel com texto, o script exibe um cartao com a descricao em arvore hierarquica TIPI/SH: Posicao como nivel base, subniveis com recuo progressivo pelos marcadores `-`, `--`, `---`, conectores visuais e badges por nivel. Os dois-pontos que abrem subniveis tambem sao considerados.
- O textarea original permanece no DOM, dentro do formulario, com o mesmo `name` e o mesmo valor; ele apenas fica oculto visualmente enquanto a arvore esta ativa. O botao `Ver texto original` alterna entre as duas visoes sem alterar o valor.
- Se o texto vier sem marcadores ou fora do padrao esperado, o card mostra o texto completo normalmente, sem truncar palavras.
- A arvore e atualizada automaticamente via `MutationObserver` e apos postbacks parciais do ASP.NET (`UpdatePanel`/`PageRequestManager`).
- NCMs cujas descricoes oficiais contem hifens no meio do texto (por exemplo, `SSD - Solid-State Drive` ou `Copolimeros de etileno - acido metacrilico`) nao sao quebrados nesses hifens.

Na primeira instalacao, o script ja entra com:

- acompanhamento fechado por padrao; clique em `Mostrar painel` para abrir
- visualizacao de apenas comentarios amarelos ativada

Se o usuario ja tinha configurado o script antes, o modo `Tudo` / `Amarelos` continua salvo; a antiga preferencia de sempre visivel e migrada para fechado para nao travar a pagina.

## O que mudou no uso

- O menu do Tampermonkey controla a preferencia global `alwaysOpen`.
- O botao inline ao lado do link nativo agora alterna apenas `Mostrar painel` / `Ocultar painel` para o item atual.
- Esse botao inline nao persiste a preferencia global e nao altera `alwaysOpen`.
- Ao trocar de item, recarregar o contexto ou abrir outro item, o comportamento volta a seguir `alwaysOpen`.
- O modo `Tudo` / `Amarelos` continua separado e continua persistente.
- Quando o historico da SIN vier misturando mais de um item, o painel tenta filtrar o acompanhamento do `IdItem` atual para evitar reaproveitar eventos do item anterior.

## Hardening de seguranca

- O userscript agora so roda em paginas `https://*.klassmatt.com.br/...`.
- O fetch do historico bloqueia respostas que tentem mudar de origem durante redirect.
- O botao `Ver inline` nao injeta mais o HTML remoto bruto; ele abre uma visualizacao segura e somente leitura.
- Scripts, formularios, imagens e outros recursos externos do HTML original sao removidos dessa visualizacao.
- Links `http` e `https` do histórico continuam clicáveis, inclusive externos, com proteção de abertura em nova aba. Links `javascript` e outros protocolos não viram âncoras executáveis.
- Na visualização segura, os links ficam acima do iframe; dentro dele aparecem como texto. O botão do cabeçalho fica indisponível durante a busca para evitar mostrar um snapshot de outro item.
- Postbacks próximos reutilizam o histórico por até cinco segundos. Fechar e abrir o painel pelo botão manual força uma nova busca; postbacks posteriores à validade também buscam novamente.

## Desenvolvimento local

Fontes e configurações usam UTF-8/LF; scripts batch usam CRLF. Arquivos publicados na raiz e em releases são preservados byte a byte. Dist é saída local ignorada pelo Git. Para revisão/busca, use src, tests e scripts; exclua tmp, node_modules, dist e releases. A baseline em tmp é preservada.


- `npm ci`
- `npm test`
- `npm run build`
- `npm run validate:release` (confere os artefatos reais em `dist`)

O build escreve somente em `dist`; nao copia para a raiz nem altera releases publicados.

O build gera:

- `dist/sin-inline.user.js`
- `dist/sin-inline.meta.js`
- `dist/latest.json`
- `dist/releases/<versao>/sin-inline.user.js`
- `dist/releases/<versao>/SHA256SUMS.txt`

## Organização do código

- `src/app.ts`: coordena o painel, preferencias, contexto atual e renderizacao.
- `src/history-repository.ts`: carrega e valida o historico, filtra por item e controla cache, requisicoes em andamento e cancelamento. Recebe apenas URL, identidade e item, sem referencias a elementos da tela.
- `src/aspnet.ts`: compartilha uma assinatura tipada do `PageRequestManager` entre painel e UNSPSC, com descoberta limitada e descarte independente dos consumidores.
- `src/http-errors.ts`: separa codigos e dados de erro das mensagens exibidas.
- `src/unspsc-quick-fill.ts`: compartilha pesquisa, selecao, fechamento, confirmacao do valor nativo e limpeza entre inicio e retomada; observa os containers relevantes e usa polling apenas na confirmacao do valor.
- `src/ncm-assist.ts`: coordena o clique automatico na aba `Fiscal` e a renderizacao do cartao hierarquico da classificacao NCM.
- `src/ncm-description.ts`: parser puro da descricao concatenada TIPI/SH, com deteccao de marcadores, parenteses e fallback seguro para texto simples.
- `src/page-lifecycle.ts`: observa mudancas de contexto, storage, navegacao e eventos ASP.NET. Notifica o app por callbacks e remove observers, listeners e timers no encerramento.

## Publicacao

Fluxo seguro para nova versao:

1. Alterar o codigo e testar localmente.
2. Atualizar a versão em `package.json` e o lockfile; o Vite lê essa versão como fonte única.
3. Rodar `npm run build`.
4. Rodar `npm run prepare:release` para preparar explicitamente os arquivos na raiz e o release versionado. Isso nao publica no GitHub Pages.
5. Publicar no GitHub Pages:
   `sin-inline.user.js`
   `sin-inline.meta.js`
   `latest.json`
   `releases/<versao>/sin-inline.user.js`
   `releases/<versao>/SHA256SUMS.txt`
6. Conferir se o `SHA256SUMS.txt` bate com o artefato versionado publicado.

A preparacao valida `dist` antes de alterar os destinos. Uma versao existente so e aceita quando seus arquivos sao identicos; conteudo divergente ou release incompleto e rejeitado sem substituir os arquivos existentes. Repetir a preparacao dos mesmos bytes e idempotente. Falhas de escrita tentam restaurar os aliases; se a restauracao falhar, o backup e preservado para recuperacao manual. A preparacao usa exclusao mutua e nao oferece garantia de transacao contra encerramento abrupto do processo.

Se a gravacao de preferencias no navegador falhar, a interface continua usando a escolha nesta sessao da pagina; apos recarregar, ela pode voltar ao ultimo valor persistido.

Repo privado de origem:

- https://github.com/YsraEstudos/Acompanhamento

## Observacoes

- O arquivo publicado e servido publicamente pelo GitHub Pages, mesmo com o repo de origem privado.
- `@updateURL` aponta para `sin-inline.meta.js`.
- `@downloadURL` aponta para o artefato versionado e imutavel em `releases/<versao>/`.
- O link publico e a forma mais simples de distribuir atualizacoes sem pedir para o pessoal colar o arquivo inteiro de novo.
