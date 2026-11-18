# Produto e serviço sem cadastro na solicitação e na cotação de compra

Contrato da API para o SAX Web e o aplicativo. Decisões aprovadas em 18/11/2026; implementação no ramo
`tarefa/item-sem-cadastro`. Script do banco: `scripts_banco/script_item_sem_cadastro.sql` (aplicado em demo e engepad
locais em 18/11/2026; versão do desktop a gravar).

## 1. O que é

Exemplo: alguém precisa de uma TV, mas o produto ainda não existe no cadastro porque o modelo depende das ofertas dos
fornecedores.

1. **Solicitação**: qualquer solicitante (343.02, sem permissão nova) pede um *produto sem cadastro* com descrição,
   quantidade e **unidade** obrigatórias, grupo opcional, especificação, link de referência e anexos (fotos/ficha). O
   *serviço sem cadastro* já existia (`solic_servico.SERVICO = 0` + `DESCRICAO_LIVRE`) e agora também pode ir para a cotação.
2. **Cotação**: o comprador leva as solicitações para a cotação como *itens sem cadastro* (pode **juntar** várias
   solicitações iguais num item só, somando as quantidades) ou inclui um item sem cadastro direto na cotação.
3. **Link do fornecedor**: para o item sem cadastro o fornecedor informa preço, desconto, IPI, prazo e também **marca,
   modelo, descrição da oferta e código no fornecedor**, e pode **anexar** foto/ficha técnica (JPG, PNG, WEBP, GIF ou PDF).
4. **Antes de gerar o orçamento/pedido** o item escolhido precisa ser **cadastrado** ("Cadastrar produto"/"Cadastrar
   serviço", cadastro rápido pré-preenchido pela oferta escolhida) ou **associado** a um cadastro existente. A partir daí ele
   é um item normal da cotação (orçamento/pedido, recebimento, avaliação de fornecedor seguem como hoje).

### Por que tabelas só da web

O desktop lê `solic_compra`/`pro_cota` com LEFT JOIN no produto e, ao gravar uma cotação (`CadCotacao.pas`), apaga e
regrava `pro_cota`, `ser_cota` e `valor_cota`. Por isso **nada sem cadastro vai para as tabelas do desktop**. Depois do
cadastro/associação a API, numa transação:

- **produto**: cria uma `solic_compra` normal (aguardando, ligada à cotação, com a data, o solicitante, a quantidade e a
  observação originais) para cada solicitação juntada que ainda aguarda; a original guarda `PRODUTO` e `SOLIC_COMPRA`;
- **serviço**: grava o serviço em `solic_servico.SERVICO` (como "Associar ao cadastro");
- inclui o item em `pro_cota` (com `LIG_ID_SOLICITACAO` = a primeira solic_compra criada) ou em `ser_cota` +
  `cotacao_servico_complemento` (escopo = especificação, unidade, data, solicitações);
- copia as ofertas para `valor_cota` (preço e desconto **só das ofertas enviadas**; rascunho do fornecedor vai com 0) e
  para `cotacao_resposta_item` (marca, código no fornecedor e "Modelo: … · Oferta: …" na observação), **mantendo a escolha**
  (`MARCADO`);
- marca o item sem cadastro com `SITUACAO = 'C'`, `COD_CADASTRO` e `FORMA_CADASTRO` (`N` novo, `E` existente).

## 2. Tabelas (todas em `${DB_PREFIX}_principal`, utf8mb4, sem chave estrangeira)

| Tabela | Uso |
|---|---|
| `solic_compra_sem_cadastro` | Solicitação de produto sem cadastro (chave **N-12**). `SITUACAO` W/A/R, `LIG_ID_COTACAO`, e depois do cadastro `PRODUTO`, `SOLIC_COMPRA`, `ASSOCIADO_POR/EM`. Some da listagem quando `SOLIC_COMPRA > 0` (a nova aparece no lugar). |
| `cotacao_item_sem_cadastro` | Item sem cadastro da cotação: `TIPO` P/S, descrição, unidade, grupo (`cad_pgru` ou `cad_sgru`), especificação/escopo, quantidade, data, `SOLICITACOES` (códigos juntados: de `solic_compra_sem_cadastro` no P, de `solic_servico` no S), `SITUACAO` A aberto / C cadastrado. Item retirado da cotação é apagado. |
| `cotacao_item_sem_cadastro_valor` | Oferta de cada fornecedor (um por item × fornecedor): disponível, preço, desconto por unidade, IPI, prazo, `MARCADO`, marca, modelo, descrição da oferta, código no fornecedor, observação, `RESPOSTA_WEB` (S = pelo link), `NO_MAPA` (N = rascunho do fornecedor, fora do mapa). |
| `compra_sem_cadastro_anexo` | Anexos (no banco, até 5 MB): `ORIGEM` S (solicitação N) ou I (item da cotação), `ENVIADO_POR` U (usuário) ou F (fornecedor, com `FORNECEDOR`), `ENVIAR_FORNECEDOR`. Anexos da solicitação de serviço continuam em `solic_servico_anexo`. |

A coluna `NO_MAPA` foi acrescentada nesta entrega (ALTER condicional no próprio script).

## 3. Solicitação de compra

### 3.1 Incluir — `POST /solicitacoes_compra` (343.02; mesmo endpoint da web e do aplicativo)

Linha de produto sem cadastro: `tipo: 'N'` ou o objeto `sem_cadastro` (os campos do produto também são aceitos direto no item).

```json
{
  "filial": 1, "solicitante": 2,
  "itens": [
    { "tipo": "P", "produto": 15, "quantidade": 2, "observacao": "Obra" },
    { "sem_cadastro": { "descricao": "TV 50 polegadas 4K", "unidade": "UN", "grupo": 0,
        "especificacao": "HDMI, Wi-Fi", "link_referencia": "loja.exemplo.com.br/tv-50" },
      "quantidade": 1, "data_expec_receb": "2026-12-01", "observacao": "Sala de reunião",
      "anexos_novos": [{ "nome": "referencia.png", "conteudo": "<base64>", "enviar_fornecedor": "S" }] },
    { "tipo": "S", "descricao_livre": "Instalação dos suportes", "quantidade": 1, "unidade": "UN",
      "escopo": "Fixar três suportes em parede de alvenaria", "observacao": "Junto com as TVs" }
  ]
}
```

Resposta 201: `{ message, codigos: [produtos], servicos: [S], sem_cadastro: [N], chaves: ["P-25", "S-1", "N-1"], chave }`.

Regras (422 com `erros`): descrição (até 255), unidade (até 10, como digitada), quantidade > 0 e observação ("para que é a
compra", igual à de produto) obrigatórias; grupo precisa existir em `cad_pgru`; link vazio ou endereço http(s) válido
(sem protocolo vira `https://`); especificação até 5.000; data esperada não pode ser passada; anexos até 5 por solicitação,
5 MB cada (PDF, imagem, Word, Excel, texto; o conteúdo de PDF/imagem é conferido). Textos gravados como digitados.

### 3.2 Ler, alterar, excluir, anexos e prévia

| Método e rota | Permissão | O que faz |
|---|---|---|
| `GET /solicitacoes_compra/sem_cadastro/:id` | 343.01 | Dados + `anexos`, `situacao_calculada`, `bloqueio_alteracao`, `permissoes`. Depois do cadastro: `convertida: true`, `solicitacao_compra` (número da solic_compra) e `produto_cadastrado { codigo, descricao }` — a tela deve abrir a solicitação nova. |
| `PUT /solicitacoes_compra/sem_cadastro/:id` | 343.03 (outro solicitante, 343.07) | `{ filial, solicitante, sem_cadastro: {...}, quantidade, data_expec_receb, observacao, anexos_novos, anexos_remover: [ids], anexos_enviar: { id: 'S'\|'N' } }`. 409 se não estiver aguardando, se estiver numa cotação ou se já virou produto. |
| `DELETE /solicitacoes_compra/sem_cadastro/:id` | 343.04 | Exclui (com os anexos). 409 se estiver em cotação ("rejeite") ou se já virou a solicitação X. |
| `GET /solicitacoes_compra/sem_cadastro/:id/resumo` | 343.01 | Prévia: dados, anexos, `cotacao_info`, `outras_parecidas` (outras N aguardando com descrição parecida), `bloqueio_exclusao`. |
| `GET /solicitacoes_compra/sem_cadastro/:id/anexo/:anexo` | 343.01 | Arquivo (`?baixar=1` para download). |
| `POST /solicitacoes_compra/sem_cadastro/:id/associar` | 343.03 | `{ produto }` já existente (o solicitante não achou): só aguardando e **fora de cotação**. Cria a solic_compra aguardando (o desktop passa a vê-la) e avisa o solicitante. Resposta: `{ solicitacao_compra, chave: "P-28" }`. Na cotação, associe pelo item da cotação. |

### 3.3 Listagem, aplicativo e ações em lote

- `GET /solicitacoes_compra` traz as N junto com produtos e serviços: `tipo: 'N'`, `chave`/`numero` `"N-12"`,
  `produto: null`, `servico: null`, `sem_cadastro: true`, `nao_cadastrado: true`, `unidade`, `especificacao`,
  `grupo_sem_cadastro`. Serviço com descrição livre também vem com `sem_cadastro: true`.
  Filtros: `tipo=P` (produtos do cadastro **e** sem cadastro), `tipo=N` (só sem cadastro), `tipo=S`; `sem_cadastro=S`.
- Filtro avançado: campos **`sem_cadastro`** ("Item sem cadastro (produto ou serviço)", S/N) e **`especificacao`**;
  "Descrição do produto" e "Grupo do produto" valem também para as N; atalho "Itens sem cadastro aguardando".
  Colunas da grid: **`sem_cadastro`** e **`especificacao`**.
- Aplicativo: `GET /solicitacoes_compra/minhas` (mesmos campos), `GET /solicitacoes_compra/minhas/N-12` (com `anexos`) e
  `GET /solicitacoes_compra/minhas/N-12/anexo/:id`.
- `POST /solicitacoes_compra/situacao` e `POST /solicitacoes_compra/excluir` aceitam `"N-12"` nas `codigos` (tudo ou nada,
  409 com `impedidas` de `tipo: 'N'`). Atender/rejeitar avisam o solicitante (link `purchase/purchase_requests/sem_cadastro/view/:id`).
- `POST /solicitacoes_compra/para_cotacao` aceita N e S livres e devolve, além de `codigos` e `servicos` (só serviços do
  cadastro), `sem_cadastro`, `servicos_sem_cadastro` e **`itens_sem_cadastro`** já no formato do corpo da cotação (um item
  por solicitação; a tela junta as iguais somando as quantidades).
- **Vínculo direto com orçamento/pedido** (`/solicitacoes_compra/vinculo*`): N-12 ou serviço sem cadastro → **422**
  "… é de um produto (serviço) sem cadastro e não pode ser ligada direto a um orçamento ou pedido: associe-a … ou leve-a
  para uma cotação e cadastre … lá."

## 4. Cotação

### 4.1 Incluir/alterar — `POST /cotacoes_compra` (029.02) e `PUT /cotacoes_compra/:id` (029.03)

Novo campo no corpo, ao lado de `itens`, `servicos` e `fornecedores`:

```json
"itens_sem_cadastro": [
  { "id": 1, "tipo": "P", "descricao": "TV 50 polegadas 4K", "unidade": "UN", "grupo": 0,
    "especificacao": "HDMI, Wi-Fi", "quantidade": 3, "data_previsao": "2026-12-01", "solicitacoes": ["N-1", "N-2"] },
  { "tipo": "S", "descricao": "Instalação dos suportes", "unidade": "UN",
    "especificacao": "Fixar três suportes…", "quantidade": 1, "solicitacoes": ["S-1"] },
  { "tipo": "P", "descricao": "Notebook 15 polegadas Core i5", "unidade": "UN", "quantidade": 1 }
]
```

- `id` = item já gravado (mantém as ofertas e os anexos); sem `id` = item novo; item aberto que não vier é **retirado**
  (apagado com as ofertas e os anexos do item; as solicitações voltam a ficar livres). Sem o campo no corpo (tela antiga),
  os itens abertos continuam como estão. Itens já cadastrados (`situacao: 'C'`) não entram no corpo: são itens normais.
- Validação (422 na lista `erros`): descrição e unidade obrigatórias, quantidade > 0 (serviço com até 2 casas), grupo
  existente (`cad_pgru`/`cad_sgru`), até 100 itens sem cadastro e 50 solicitações por item; cada solicitação em um item só,
  aguardando, da empresa da cotação, ainda sem cadastro e livre (ou já desta cotação). "Inclua ao menos um produto ou um
  serviço" conta os itens sem cadastro.
- Fornecedor que sai da cotação leva as ofertas dele nos itens sem cadastro e os anexos que ele enviou.

### 4.2 Leitura — `GET /cotacoes_compra/:id`

Novos campos:

```json
{
  "itens_sem_cadastro": [{
    "id": 1, "chave": "N:1", "sem_cadastro": 1, "tipo": "P", "sequencia": 1,
    "descricao": "TV 50 polegadas 4K", "unidade": "UN", "grupo": 0, "grupo_nome": "", "especificacao": "HDMI, Wi-Fi",
    "quantidade": 3, "data_previsao": "", "solicitacoes": [1, 2],
    "solicitacoes_info": [{ "codigo": 1, "numero": "N-1", "situacao": "W", "data": "2026-11-18", "quantidade": 1, "unidade": "UN",
      "solicitante": 2, "solicitante_nome": "Carla Menezes Duarte", "ligada": true, "produto": null, "solic_compra": null }],
    "situacao": "A", "situacao_nome": "Sem cadastro", "cadastro": null,
    "oferta_escolhida": { "fornecedor": 4, "preco": 2899.9, "marca": "Samsung", "modelo": "UN50CU7700", "descricao_oferta": "…", "codigo_fornecedor": "SAM-50CU", "...": "..." },
    "ofertas_rascunho": 0,
    "anexos": [
      { "id": 3, "origem": "item", "nome": "tv_ficha.jpg", "tipo": "image/jpeg", "tamanho": 110, "enviado_por": "fornecedor", "fornecedor": 4, "enviar_fornecedor": "N" },
      { "id": 1, "origem": "solicitacao", "solicitacao": "N-1", "nome": "referencia.png", "enviado_por": "usuario", "enviar_fornecedor": "S" }
    ]
  }],
  "pendentes_cadastro": 1
}
```

- Item já cadastrado: `situacao: 'C'` e `cadastro: { tipo, codigo, descricao, forma: 'N'|'E', forma_nome, por, em }` (fica
  como histórico; o item real está em `itens`/`servicos`).
- `ofertas` inclui as dos itens sem cadastro abertos (só as enviadas, não o rascunho), com `sem_cadastro: <id>`, `tipo`,
  `marca`, `modelo`, `descricao_oferta`, `codigo_fornecedor`.
- `mapa.itens` inclui os abertos com **`chave: "N:<id>"`** e `sem_cadastro: <id>`; as ofertas deles no mapa trazem também
  `modelo` e `descricao_oferta`. `avaliacao.notas` traz `sem_cadastro` e `chave` nesses itens (o `codigo` é o id do item).
- Listagem (`GET /cotacoes_compra`): `itens` conta os sem cadastro abertos e há `itens_sem_cadastro` (quantos faltam
  cadastrar); a busca por texto procura na descrição deles; filtro avançado `tem_sem_cadastro`, `itens_sem_cadastro`,
  `descricao_sem_cadastro`; coluna `itens_sem_cadastro`; atalho "Com item sem cadastro a cadastrar ou associar".
  `GET /cotacoes_compra/:id/resumo` traz `total_sem_cadastro` e `itens_sem_cadastro` (até 8).
- `GET /cotacoes_compra/solicitacoes?filial=&cotacao=` traz também `sem_cadastro` (N aguardando livres, com `anexos`
  = quantidade) e os serviços `nao_cadastrado: true` (vão como item sem cadastro de serviço).

### 4.3 Respostas, escolha e geração

- `PUT /cotacoes_compra/:id/respostas/:fornecedor` (029.03): `itens_sem_cadastro: [{ id, disponivel, preco, desconto,
  perc_ipi, prazo_entrega_dias, marca, modelo, descricao_oferta, codigo_fornecedor, observacao }]` (serviço: 2 casas, sem IPI).
  Item que não está mais aberto → 422 "… já foi cadastrado ou retirado. Recarregue."
- `PUT /cotacoes_compra/:id/vencedores`: `{ vencedores: [{ sem_cadastro: 1, fornecedor: 4 }] }` (ou `fornecedor: null`
  para desmarcar). `POST /:id/marcar_menores` também escolhe os itens sem cadastro.
- **`POST /cotacoes_compra/:id/gerar_orcamentos`**: enquanto houver item sem cadastro **escolhido** para um dos
  fornecedores pedidos, nada é gerado — **422**:

```json
{
  "message": "Não foi possível gerar os orçamentos:<ul>…</ul>",
  "erros": ["O produto sem cadastro \"TV 50 polegadas 4K\" está escolhido para Brilho Elétrica e ainda não tem cadastro: use \"Cadastrar produto\" ou \"Associar a um produto existente\" no item antes de gerar o orçamento."],
  "itens_sem_cadastro": [{ "id": 1, "tipo": "P", "descricao": "TV 50 polegadas 4K", "fornecedor": 4, "nome": "Brilho Elétrica" }]
}
```

  **Decisão (sem oferta escolhida)**: item sem cadastro **sem** fornecedor escolhido **não bloqueia** — ele fica de fora,
  como o item normal sem vencedor; as solicitações dele continuam ligadas à cotação (podem ser rejeitadas ou ir para outra
  cotação depois de cancelar). Gerar só para um fornecedor ("Gerar orçamento para este fornecedor") só é bloqueado pelos
  itens sem cadastro escolhidos para ele. A cotação **não passa a Aprovada** enquanto houver item sem cadastro aberto
  escolhido (contado junto com `valor_cota` marcado sem orçamento).

### 4.4 Cadastrar, associar, sugestão e anexos (rotas novas)

| Método e rota | Permissão | Corpo / resposta |
|---|---|---|
| `GET /cotacoes_compra/:id/itens_sem_cadastro/:item/sugestao_cadastro` | 029.01 | Produto: `{ tipo: 'P', produto: { descricao, aplicacao, grupo, marca, tipo, num_original (modelo), unidades: [{ codunid, fator_qtde: 1, fator_val: 1, padr_ent: 'S', padr_sai: 'S' }], fornecedores: [{ fornecedor, cod_prod }] }, oferta, faltam: ['class_fiscal', 'grupo', 'tipo', 'unidades'], avisos: [...] , item, permissoes: { cadastrar, associar } }`. Serviço: `{ tipo: 'S', servico: { descricao, grupo }, oferta, faltam, exige_modelo_marca }`. A descrição sugerida é a descrição da oferta escolhida (ou a do item + marca + modelo); unidade e marca são procuradas pelo nome no cadastro. |
| `POST …/:item/cadastrar` | 029.03 + **009.02** (produto) ou **013.02** (serviço) | Produto: o mesmo corpo do `POST /produto` (o que não vier é completado pela sugestão). O cadastro é feito **pelo próprio controller do cadastro de produtos** (mesmas regras, parâmetros, setores, log), sem regra repetida: 422 `{ message, problemas, faltam, sugestao }`; 409 `{ confirmar: 'codigo_barras'\|'referencia' }` → reenviar com `confirmar_<chave>: true`; 403 com o caminho da permissão. Serviço: `{ descricao, grupo, marca, modelo }` pelo cadastro de serviços. Sucesso 200: `{ message, item, tipo, produto\|servico, descricao, forma: 'N', solicitacoes_criadas: [{ codigo, origem: 'N-1' }], solicitacoes_associadas: ['N-1', 'S-1'] }`. Se o cadastro gravar mas a cotação tiver mudado nesse meio-tempo, a resposta diz que o cadastro ficou e pede "Associar" (`cadastrado: <codigo>`). |
| `POST …/:item/associar` | 029.03 | `{ produto }` ou `{ servico }` já cadastrado. **Por que 029.03**: associar não cria cadastro, só altera a cotação (como "Associar ao cadastro" da solicitação de serviço, que usa a de alterar a solicitação). 422: produto/serviço inexistente, inativo, com grade ou **já na cotação** (um item por produto; uma linha por serviço). |
| `POST …/:item/anexos` | 029.03 | `{ nome, conteudo (base64), enviar_fornecedor: 'S'\|'N' (padrão S) }` — até 5 do comprador por item, 5 MB. |
| `GET …/:item/anexos/:anexo?origem=item\|solicitacao\|solicitacao_servico` | 029.01 | O arquivo (do comprador, do fornecedor ou da solicitação juntada). |
| `DELETE …/:item/anexos/:anexo` | 029.03 | Só os do item (os da solicitação se apagam na solicitação). |

Mensagens de 409 comuns: cotação não está em aberto ("Reabra a cotação antes"); item já cadastrado/associado ("O item …
já foi cadastrado: 9012 - …"); "Outro usuário acabou de cadastrar ou retirar este item. Atualize a tela."

**Um serviço por cotação**: o desktop (`CadCotacao.pas`, linha 608) não deixa o **mesmo serviço** em duas linhas ("Este
Serviço já está incluso"). O item de serviço sem cadastro entra nessa regra quando vira cadastro: associar/cadastrar para
um serviço que já está na cotação → 422 "… já está nesta cotação (a cotação tem uma linha por serviço, como o SAX desktop):
ajuste a quantidade e o escopo do serviço que já está nela e retire este item". Vale o mesmo para produto (um item por produto).

### 4.5 Cancelar, reabrir, duplicar e excluir a cotação

- **Cancelar**: as solicitações sem cadastro que aguardavam ficam livres (`LIG_ID_COTACAO = 0`); o item guarda a lista
  `SOLICITACOES` para reabrir.
- **Reabrir** a cancelada: as solicitações dos itens abertos que ainda aguardam e continuam livres voltam para a cotação
  (as que entraram em outra cotação ficam fora; o item mostra `ligada: false`).
- **Duplicar**: os itens sem cadastro abertos vão para a cotação nova **sem** solicitações e **sem** ofertas; os já
  cadastrados vão como itens normais (já estão em `pro_cota`/`ser_cota`).
- **Excluir**: apaga os itens, as ofertas e os anexos dos itens; as solicitações voltam a aguardar sem cotação.
- Solicitação N **rejeitada** enquanto está na cotação continua listada no item, mas não é convertida no cadastro (só as
  aguardando viram solic_compra).

## 5. Link público do fornecedor (`/cotacao_publica`, só o front com `x-chave-front`)

- `POST /cotacao_publica/abrir` traz também:
  - `itens_sem_cadastro: [{ item: '<chave opaca n…>', tipo: 'produto'|'servico', descricao, especificacao, unidade, quantidade, data_desejada }]`;
  - em `anexos`: os do comprador e das solicitações marcados "enviar ao fornecedor" (`{ anexo, nome, tamanho, item }`) e
    os que ele mesmo enviou (`enviado_por_voce: true`, pode apagar); anexos de outros fornecedores nunca aparecem;
  - `anexo_limites: { tamanho_maximo, por_item: 5, tipos: ['pdf','jpg','jpeg','png','webp','gif'] }`;
  - em `resposta.itens_sem_cadastro`: o que ele já gravou (inclusive rascunho).
- `rascunho` / `enviar`: `resposta.itens_sem_cadastro: [{ item, disponivel, preco, desconto, perc_ipi, prazo_entrega_dias,
  marca, modelo, descricao_oferta, codigo_fornecedor, observacao }]`. O rascunho grava com `NO_MAPA = 'N'` (não vai para o
  mapa); o envio exige, em cada item sem cadastro, preço ou "Não tenho" **e** o que está oferecendo (marca, modelo ou
  descrição da oferta). A recusa zera os preços (também do rascunho).
- `POST /cotacao_publica/anexo_enviar` `{ token, item, anexo: { nome, conteudo (base64) } }`: JPG/PNG/WEBP/GIF/PDF até
  5 MB (conteúdo conferido pela assinatura do arquivo), 5 por item e fornecedor; corpo até 7 MB nesta rota (as outras
  continuam com 200 KB). Avisa o comprador no sino. 409 `recarregar` se o item já foi cadastrado/retirado.
- `POST /cotacao_publica/anexo_excluir` `{ token, anexo }`: apaga um arquivo que ele mesmo enviou.
- `POST /cotacao_publica/anexo` baixa também os anexos dos itens sem cadastro (mesma chave opaca de `abrir`).

## 6. Auditoria, avisos e visibilidade

- Log (`utils/auditoria.js`): solicitação N em `solic_compra_sem_cadastro` (rótulos de `ROTULOS_SOLICITACAO`: Descrição
  (produto sem cadastro), Unidade, Grupo, Especificação, Link de referência…); cotação (`cad_cota`) com o campo "Itens sem
  cadastro" e as ofertas "Sem cadastro: <descrição>"; item em `cotacao_item_sem_cadastro` (situação, cadastro, anexos);
  solic_compra criada (`I`), produto/serviço cadastrados (`cad_prod`/`cad_serv`, pelo próprio cadastro).
- Aviso ao solicitante (sino) quando o pedido vira cadastro: "Seu pedido de TV 50" (solicitação N-1) virou o produto 9012 -
  … e segue na cotação 13. O número da solicitação passou a ser 26." (um por solicitante, sem avisar quem fez).
- Visibilidade por empresa (Liberação de filial) em todas as leituras, listagens e na conferência das solicitações.

## 7. O que o SAX Web e o aplicativo precisam fazer

**SAX Web — Solicitações de compra**
- No formulário, opção "Não achei o produto" na linha de produto: descrição, unidade (obrigatórias), grupo, especificação,
  link de referência e anexos; grava pelo `POST /solicitacoes_compra` com `sem_cadastro`.
- Telas de ver/editar `purchase/purchase_requests/sem_cadastro/view/:id` e `/edit/:id` (rotas usadas nos avisos), com
  "Associar a um produto" (fora de cotação). Se `convertida`, redirecionar para a solicitação `solicitacao_compra`.
- Grid: selo "Sem cadastro" (`sem_cadastro`), número "N-12", colunas/filtros novos; prévia pelo `/sem_cadastro/:id/resumo`.
- "Criar cotação com as selecionadas": usar `itens_sem_cadastro` do `para_cotacao` e oferecer "Juntar" as iguais.
- Incluir as tabelas em `App\Controllers\Param\UserLog::CADASTROS`: `solic_compra_sem_cadastro` (Solicitação de produto sem
  cadastro → `purchase/purchase_requests/sem_cadastro/view/{id}`) e `cotacao_item_sem_cadastro` (Item sem cadastro da cotação;
  o registro é o ID do item — abrir a cotação dele, ex.: rota que leia o item e redirecione, ou mostrar sem link).

**SAX Web — Cotações**
- Bloco "Itens sem cadastro" no formulário (incluir/editar/retirar/juntar solicitações) e no mapa (chave `N:<id>`, marca,
  modelo e descrição da oferta, anexos dos fornecedores).
- Botões "Cadastrar produto/serviço" (abre o cadastro rápido com a `sugestao_cadastro`, mostra `faltam` e os `problemas` do
  422, trata o 409 `confirmar`) e "Associar a um existente" (busca compartilhada de produto/serviço).
- No 422 do gerar orçamento, usar `itens_sem_cadastro` para levar o usuário a cada item.
- Página pública do fornecedor (front `CotacaoFornecedor`): bloco dos itens sem cadastro com marca, modelo, descrição da
  oferta, código, preço/desconto/IPI/prazo e o envio/remoção de anexos (`anexo_enviar`/`anexo_excluir`; o proxy do front
  precisa aceitar corpo até 7 MB nessa rota).
- Wiki: revisar os posts de Solicitações de compra, Cotações e da página do fornecedor (prints só do demo).

**Aplicativo**
- Solicitar produto sem cadastro no mesmo `POST /solicitacoes_compra` (`sem_cadastro`, com fotos em `anexos_novos`).
- "Minhas": tratar `tipo: 'N'` (número N-12, unidade própria, especificação, anexos em `/minhas/N-12/anexo/:id`) e o aviso
  de que virou produto (link para a solicitação nova).

## 8. Fora desta entrega / observações

- As fotos do fornecedor não são copiadas para as fotos do produto cadastrado (ficam no item da cotação).
- A solicitação 2933 da engepad aponta para o produto 10284, que não existe no cadastro: só avisada, não foi alterada.
- Versão do script na `versao_script_sax`: a gravar.
