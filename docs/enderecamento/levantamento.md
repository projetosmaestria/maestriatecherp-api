# Endereçamento (Endereços, Áreas e Setores de endereçamento): levantamento

Levantamento de 20/11/2026 para ajustar ao padrão atual as três telas do SAX Web em **Compras > Estoque**:
`purchase/addressing` (Endereçamentos), `purchase/addressing_area` (Áreas de endereçamento) e
`purchase/addressing_sector` (Setores de endereçamento). Só levantamento e proposta: nada foi alterado.

## 1. Como funciona hoje

### Hierarquia (só existe no SAX Web e no aplicativo)

```
Empresa (filial) ─ Setor de estoque (setores)
                     └─ Área de endereçamento (enderecamento_area: filial_id, setor_id, exige_qtd_min_max)
                          └─ Setor de endereçamento (enderecamento_setor: filial_id, area_id)
                               └─ Endereço (enderecamento: id_filial, id_area, id_setor, nome, seta)
                                    ├─ Produtos do endereço (vinculo_prod_enderecamento: qtd_minima, qtd_maxima)
                                    └─ Pedidos de reposição (vinculo_prod_ender_requisicao: situação P/F)
```

A filial é gravada em três níveis, escolhida livremente em cada um (nada confere se a área, o setor e o endereço são
da mesma empresa nem se o setor de endereçamento é da área escolhida no endereço).

Criadas em maio/2026 (Thiago, commits `30bf136`/`249823a` na API e `0e0a80fe`/`98d0affa` no front). As tabelas não
têm script em `scripts_banco/`: são criadas por `sync({ alter: true })` do Sequelize em
`models/enderecamento/vinculo_prod_ender_requisicao.js`, **a cada primeira consulta de cada empresa**
(`fachada.aoAbrirEmpresa`) — o que roda `ALTER TABLE` nas bases dos clientes sem controle de versão.

### SAX Web (front)

| Item | Endereçamentos | Áreas | Setores |
|---|---|---|---|
| Controller | `app/Controllers/Purchase/Addressing.php` (+ `linkProduct`, `link_product_req`) | `Addressing_area.php` | `Addressing_sector.php` |
| Views | `app/Views/purchase/addressing/{index,form,link_product,link_product_req}.php` | `addressing_area/{index,form}.php` | `addressing_sector/{index,form}.php` |
| JS | `public/dist/js/purchase/addressing/{create,edit,view,index,link_product,link_product_req}.js` + `utils/datatable.js` | idem `addressing_area/` | idem `addressing_sector/` |
| Rotas | `Routes.php` 783–798, grupo `auth`+`modulo` | | |
| Menu | `admin_sidebar.php` 748–763 (Compras > Estoque) | | |
| Layout | AdminLTE antigo, modal "Filtro (F8)", modal "Colunas", "Outras opções" | idem | idem |
| Colunas da grid | Cód., Filial, Descrição, Área, Setor, Seta, Situação | Cód., Filial, Setor, Descrição, Ativo | Cód., Filial, Descrição, Ativo |
| Filtros | só Ativo (no modal) | só Ativo | só Ativo |
| Exportação | botões do DataTables (só a página visível) | idem | idem |
| Seleção | checkbox na coluna 0 | idem | idem |
| Remover | modal existe, sem ação ligada ao JS | idem | idem |
| Permissões | nenhuma (`has_permission`/`sem_permissao` ausentes) | nenhuma | nenhuma |
| Formulário | 3 arquivos (create/edit/view), modais de busca próprios em `<table>` | idem | idem |
| Histórico | não | não | não |

Defeitos encontrados (front):

- Endereçamentos: o filtro Ativo manda `S`/`N`, mas o JS converte só `A`/`I` → o filtro sempre vai vazio (lista tudo).
- Endereçamentos: a API não devolve `total` → `recordsTotal` indefinido, paginação quebrada.
- Áreas e Setores: o total usado é o tamanho da página → a grid nunca passa da primeira página.
- Formulário de endereço lista áreas e setores com `situacao: 'A'`, que a API ignora (traz inativos) e não filtra os
  setores pela área escolhida.
- `language` pelo CDN (`//cdn.datatables.net/.../pt-BR.json`) em vez de `IDIOMA_DATATABLE`.
- "Vincular produtos" (`link_product`) e "Requisições Solicitadas" (`link_product_req`) são telas à parte, fora do padrão.

### API

| Recurso | Rotas (`endpoints.js` 272–277) | O que faz |
|---|---|---|
| `/enderecamento` | GET, GET/:id, POST, PUT/:id, DELETE/:id | CRUD; lista com `texto` (LIKE no nome), `id_filial`, `id_area`, `id_setor`, `setor_estoque_id`, `ativo`; **sem total** |
| `/enderecamento_area` | idem | CRUD; lista com `texto`, `filial_id`, `ativo`; devolve array (sem total) |
| `/enderecamento_setor` | idem | CRUD; lista com `texto`, `filial_id`, `ativo`; devolve array (sem total) |
| `/vinculo_prod_enderecamento` | GET, POST /sync, DELETE/:id, GET /por_codigo_barras/:barcode | troca todos os produtos de um endereço (apaga e recria, sem transação) e **regrava `prod_setor.LOCAL_PRODUTO`** com os nomes dos endereços do produto no setor de estoque da área, unidos por " / " |
| `/vinculo_prod_ender_requisicao` | GET, POST, PUT /:id/finalizar | pedido de reposição do produto no endereço (P pendente, F finalizado); um pendente por produto |

O que falta no padrão (API): `helper.verificarPermissao` em nenhuma gravação; nenhuma `auditoria.registrar`;
nenhum filtro de filiais (`filiais.condicao`); validação de vínculos (422) inexistente — o `req.body` vai direto para
o `create/update`; exclusão sem conferir uso (apaga área com setores e endereços, endereço com produtos; endereço com
pedido de reposição dá erro 500 pela chave estrangeira); `GET /vinculo_prod_enderecamento` usa `req.query` inteiro como
`where`; sem catálogo de colunas/filtro avançado, sem exportação, sem resumo para prévia.

Defeito fora das telas: `controllers/compra/setor.js` (exclusão de setor de estoque) confere
`enderecamento WHERE id_setor = :codigo`, mas `enderecamento.id_setor` é o **setor de endereçamento**, não o de
estoque. O certo é pelo `enderecamento_area.setor_id` (que já está na linha seguinte) — a linha do endereço deve sair
ou passar a juntar com a área.

## 2. Quem usa esses cadastros

| Onde | Uso |
|---|---|
| `api/services/vendas/movimento_pro_orca.js` (separação de pedido no **aplicativo**) | `LEFT JOIN vinculo_prod_enderecamento` + `enderecamento` (ativo) para mostrar "Endereço: …" em cada item e **ordenar a lista de separação** pela ordem natural do nome (A1-1 < A1-2 < A2-1). Não filtra por setor nem filial; com mais de um endereço, o `GROUP BY` escolhe um qualquer. |
| Aplicativo `saxweb-aplicativo/lib/screens/compras/enderecamento/` | listas e formulários de endereço, área e setor; leitor do QR Code do endereço (`GET /enderecamento?texto=<lido>` e pega o primeiro); vínculo de produtos; pedidos de reposição. Menu em `screens/modulos/compras/compras_estoque_screen.dart`. Sem conferência de permissão. Aceita resposta em lista ou `{ data }`. |
| Aplicativo `screens/vendas/separacao/separacao_pedido_detalhes_screen.dart` e `separacao_scanner_continuo_screen.dart` | mostram `enderecamento_nome` e ordenam por ele |
| `prod_setor.LOCAL_PRODUTO` (gravado pelo vínculo) | lido pelo desktop (Produtos, Saldo por setor `PRODSETOR.pas`, `CadLocalProduto.pas`), pela etiqueta `item.local` (`services/etiquetas`), pelo painel de operações do PPCP (`controllers/ppcp/operacoes.js`) e pela busca de produtos do desktop |
| `controllers/compra/setor.js` | impede excluir setor de estoque usado por área (e, com o defeito acima, por endereço) |
| SAX Separação Windows (`sax-separacao`) | **não usa** endereços |
| Nota de entrada / endereçamento de notas no SAX Web | **não existe** |

## 3. Desktop

Não há form equivalente às três telas. O desktop tem duas coisas parecidas, com tabelas próprias:

1. **Local do produto** (texto livre por produto × setor de estoque): `_Shared/CadLocalProduto.pas`
   (`TfrmCadLocalProduto`), grava `prod_setor.LOCAL_PRODUTO` (varchar 200) e o histórico `prod_setor_historico`
   (local anterior/atual, usuário, data e hora). Permissão **009.42 "Altera Local do Produto"**. É o mesmo campo que o
   vínculo do SAX Web reescreve — hoje **sem** histórico e por cima do que o usuário digitou no desktop.
2. **Módulo ARMAZÉM (WMS)** — `Forms And Units/ARMAZEM/` (26 fontes, ~9.900 linhas), visível só com o parâmetro
   do sistema `ATIVAR_RECURSOS_WMS = 'S'` (`u_menucompra.pas` 606), galpão padrão em `GALPAO_PADRAO_WMS`:
   - Tabelas `amz_*`: galpão (`amz_galpao`, com setores de estoque em `amz_galpao_setor` e ruas em
     `amz_galpao_ruas`), ruas, estruturas, prédios (níveis × posições), endereços gerados
     (`amz_predios_endereco`, único por prédio+nível+posição, com OCUPADO), endereço do produto com quantidade
     (`amz_endereco_produto`), histórico de entradas/saídas (`amz_historico`) e reservas da separação
     (`amz_endereco_lotes_ped`).
   - Forms: `uFrmGalpao`, `uFrmEstruturaArmazem`, `uFrmPrediosArmazem`, `uFrmRuasArmazem`,
     `uFrmEnderecoNotasPendentes` + `uFrmConsultaEnderecoNota` (endereçamento da nota), `uFrmEnderecamentoProduto`,
     `uFrmConsultaEnderecoProdutos`, `uFrmEnderecosArmazem`, `uFrmEtiquetasArmazem` (etiquetas de endereço).
   - Integração com acertos, faturamento e saldo por setor (`TEnderecoProdutoUtils.gerar_historicoEnderecamento` em
     `CADACERTOS.pas`, `OrdensFatur.pas`, `Produtos.pas`; menus "Consultar endereçamento no armazém" em `ACERTOS.pas`
     e `PRODSETOR.pas`).
   - Permissões (módulo 13 ARMAZÉM, `ARMAZEM-TREEVIEW.TRV`, já no banco): **581** Galpão, **582** Estruturas,
     **583** Prédios, **584** Ruas (01–04), **585** Endereçamento da nota (01–05 + 06 Estornar), **586** Endereço de
     produtos (01 Consultar, 02 Ativar recursos do armazém para o produto, 03 Desativar, 04 Endereçar o produto,
     05 Impressão de etiquetas).

O modelo do WMS do desktop (galpão/rua/prédio/nível/posição com quantidade por endereço) é **outro** modelo, mais
completo, e não conversa com as tabelas do SAX Web. Na engepad `ATIVAR_RECURSOS_WMS = 'N'` e todas as `amz_*` estão
vazias.

Parâmetros `ZCAD_PARA*`/`ZCAD_EMPR*` lidos: só os dois do WMS acima (não valem para as telas do SAX Web). Não há
parâmetro do desktop para área/setor/endereço do SAX Web.

Observação: o `newsax` local está no ramo `tarefa/separacao-trava` (não `develop`); a leitura foi feita com
`git show develop:<arquivo>` e pelos arquivos da pasta (ARMAZEM não difere).

## 4. Revisão do banco (engepad local, 127.0.0.1:3307, só leitura)

### Volume

| Tabela (`_principal`) | engepad | demo |
|---|---|---|
| `enderecamento` | 0 | 0 |
| `enderecamento_area` | 0 | 0 |
| `enderecamento_setor` | 0 | 0 |
| `vinculo_prod_enderecamento` | 0 | 0 |
| `vinculo_prod_ender_requisicao` | 0 | 0 |
| `amz_*` (11 tabelas) | 0 | 0 |
| `prod_setor` com `LOCAL_PRODUTO` preenchido | 0 de 221.735 | — |
| `prod_setor_historico` | 0 | — |

Não há dados para medir vínculos zerados/nulos/órfãos nas bases locais: a medição precisa ser feita na base do
cliente que usa o recurso (a definir, com autorização; o 241 não foi acessado). As consultas estão na seção 4.3.

### 4.1 Estrutura

| Tabela | Chave | Índices | Unicidade | Observações |
|---|---|---|---|---|
| `enderecamento` (latin1) | `codigo` | filial, área, setor, ativo, data | **nenhuma** | `ativo` tinyint (1/0), diferente das outras (S/N); `seta` enum C/B/D/E/CD/CE/BD/BE; `id_filial`, `id_area`, `id_setor` NOT NULL sem padrão; sem data/usuário de alteração |
| `enderecamento_area` (latin1) | `codigo` | **nenhum** (falta `filial_id`, `setor_id`) | nenhuma | `ativo` enum S/N padrão S; `exige_qtd_min_max` S/N |
| `enderecamento_setor` (latin1) | `codigo` | **nenhum** (falta `area_id`, `filial_id`) | nenhuma | `ativo` padrão **'N'** (setor nasce inativo se a API não mandar) |
| `vinculo_prod_enderecamento` (utf8) | `codigo` | endereço, produto | **falta** (`enderecamento_id`, `produto_id`) | `qtd_minima`/`qtd_maxima` **int** — não aceita quantidade fracionada |
| `vinculo_prod_ender_requisicao` (latin1) | `id` | endereço | — | FK para `enderecamento` (ON DELETE NO ACTION, criada pelo `sync`); sem usuário que pediu nem quem finalizou |
| `prod_setor.LOCAL_PRODUTO` | — | — | — | varchar(200): a junção " / " dos nomes pode passar de 200 caracteres |

Nenhum gatilho em `prod_setor`.

### 4.2 Front × API

| Campo / lista | Front envia | API grava | Situação |
|---|---|---|---|
| Endereço `ativo` | 1/0 | boolean | ok |
| Endereço filtro `ativo` | `''` sempre (defeito) | — | corrigir |
| Endereço: áreas/setores na busca | `situacao: 'A'` | ignora (usa `ativo`) | corrigir |
| Área `filial_id`, `setor_id`, `descricao`, `exige_qtd_min_max`, `ativo` S/N | sim | sim | ok, sem validação |
| Setor `filial_id`, `area_id`, `descricao`, `ativo` S/N | sim | sim | ok, sem validação |
| Vínculo `produtos[{produto_id, qtd_minima, qtd_maxima}]` | sim | apaga e recria | sem transação, sem conferir produto/setor |

### 4.3 Medições a rodar na base do cliente (quando autorizado)

```sql
-- vínculos de endereço (filial, área, setor) zerados, nulos e órfãos
SELECT COUNT(*) total,
  SUM(e.id_area = 0) area_zero, SUM(e.id_area > 0 AND a.codigo IS NULL) area_orfa,
  SUM(e.id_setor = 0) setor_zero, SUM(e.id_setor > 0 AND s.codigo IS NULL) setor_orfao,
  SUM(e.id_filial > 0 AND f.CODIGO IS NULL) filial_orfa,
  SUM(s.area_id <> e.id_area) setor_de_outra_area, SUM(a.filial_id <> e.id_filial) area_de_outra_filial
FROM <p>_principal.enderecamento e
LEFT JOIN <p>_principal.enderecamento_area a ON a.codigo = e.id_area
LEFT JOIN <p>_principal.enderecamento_setor s ON s.codigo = e.id_setor
LEFT JOIN <p>_principal.empresas f ON f.CODIGO = e.id_filial;
-- área: setor de estoque e filial; setor: área; vínculos: produto e endereço órfãos; repetidos
SELECT enderecamento_id, produto_id, COUNT(*) q FROM <p>_principal.vinculo_prod_enderecamento GROUP BY 1,2 HAVING q > 1;
SELECT id_filial, nome, COUNT(*) q FROM <p>_principal.enderecamento GROUP BY 1,2 HAVING q > 1;
```

## 5. Proposta de decisões (para aprovação)

Recomendação em **negrito** em cada uma.

1. **Modelo.** Manter o modelo próprio do SAX Web (Área → Setor → Endereço) ou migrar para o WMS do desktop (`amz_*`)?
   **Manter o do SAX Web**; o WMS do desktop (581–586) continua só no desktop e fica fora desta etapa.
2. **Permissões.** Não há código no desktop para estas telas (581–586 são do WMS, com outro significado).
   **Criar 1039 Endereços** (01 Consultar, 02 Novo, 03 Alterar, 04 Excluir, 05 Relatórios e etiquetas,
   06 Vincular produtos ao endereço, 07 Pedidos de reposição: pedir e finalizar), **1040 Áreas de endereçamento** e
   **1041 Setores de endereçamento** (01–05 padrão), no módulo Vendas/Shopping-Vendas ao lado da 053
   (Estoque), com script, `PERMISSOES.xml` e `.TRV` do desktop e registro em `saxweb-ia/registro/permissoes.md`.
   Alternativa: um código só (1039) para os três cadastros.
3. **Filial derivada.** **A filial da área vem do setor de estoque escolhido** (`setores.FILIAL`); o setor de
   endereçamento herda a filial da área e o endereço herda área e filial do setor de endereçamento. Os campos
   continuam gravados (o aplicativo e a separação leem), mas a API os preenche e recusa (422) combinações
   incoerentes. No formulário do endereço basta escolher o **setor de endereçamento**; área e filial aparecem só
   para leitura.
4. **Visibilidade por filial.** Aplicar `filiais.condicao(req, '<tabela>.filial')` nas três listagens, contagens,
   exportações, prévia, buscas e no vínculo/reposição; leitura de registro de filial não liberada → 404; gravação em
   filial não liberada → 403. **Sim**, como em Setores de estoque (050). A separação do aplicativo passa a mostrar só o
   endereço da filial do pedido (decisão 13).
5. **Unicidade.** **Nome do endereço único por filial** (sem diferenciar maiúsculas), descrição da área única por
   setor de estoque e descrição do setor única por área; vínculo (endereço, produto) único. Índice único no banco para
   o vínculo; as demais conferidas na API (o desktop não grava nessas tabelas, mas manter só na API evita falha com
   dados antigos repetidos).
6. **Exclusão bloqueada por uso (409, tudo ou nada).** Área com setores ou endereços; setor com endereços; endereço com
   produtos vinculados ou pedido de reposição. **Sim**; o caminho é inativar. Corrigir também a conferência errada em
   `controllers/compra/setor.js` (endereço pelo setor de estoque via área).
7. **Inativo.** Área/setor inativos não aparecem nas buscas de cadastro; endereço inativo some da separação e do
   leitor de QR. **Inativar área ou setor não inativa os filhos** (só avisa a quantidade).
8. **Colunas e filtro avançado.**
   - Endereços: colunas padrão Endereço (nome, `grid-titulo`) + área/setor (`grid-subtitulo`), Setor de estoque,
     Filial, Seta, Qtde. de produtos, Reposições pendentes, Situação; opcionais Data de cadastro, Exige mín./máx.
     Filtros na tela: busca, Filial, Setor de estoque, Área, Setor, Situação (segmentado). Filtro avançado: todos esses +
     "tem produto", "produto vinculado" (código/descrição), "reposição pendente", seta, data de cadastro.
   - Áreas: Descrição, Setor de estoque, Filial, Exige mín./máx., Qtde. de setores, Qtde. de endereços, Situação.
   - Setores: Descrição, Área, Setor de estoque, Filial, Qtde. de endereços, Situação.
   **Sim**, com catálogos `COLUNAS`/`CAMPOS` em `api/controllers/enderecamento/*_filtros.js` e registro em
   `grid_preferencia` e `filtro_salvo`.
9. **Prévia e Mais ações.** **Endereços: com prévia** (identificação, área/setor/setor de estoque/filial, seta,
   produtos neste endereço com mín./máx. e saldo do produto no setor de estoque, reposições pendentes) e Mais ações:
   Produtos neste endereço (janela), Vincular produtos, Pedir reposição, Reposições do endereço, Imprimir etiqueta,
   Abrir área / setor. **Áreas e Setores: sem prévia** (cadastros auxiliares pequenos), com Mais ações "Endereços desta
   área/deste setor" (abre Endereços filtrada) e "Setores desta área".
10. **Vínculo de produtos.** Sai da tela à parte `link_product` e vira seção "Produtos neste endereço" no formulário
    do endereço (busca de produto pelo componente compartilhado; mín./máx. quando a área exige), gravação em
    transação com auditoria. `qtd_minima`/`qtd_maxima` passam a **decimal** (unidade base do produto). Também
    "Endereços do produto" nas Mais ações de **Produtos**. **Sim.**
11. **`prod_setor.LOCAL_PRODUTO`.** Hoje o vínculo reescreve o local digitado no desktop (009.42) sem histórico.
    **Continuar preenchendo** (é o que o desktop, as etiquetas e o PPCP leem), mas: gravar `prod_setor_historico`
    como o desktop, limitar a 200 caracteres e só sobrescrever quando o produto tiver endereço no setor (sem endereço,
    manter o texto do usuário). Alternativa: parar de escrever e deixar o campo só para o desktop.
12. **Pedidos de reposição** (`vinculo_prod_ender_requisicao`). O nome "Requisições" confunde com 053. **Renomear na
    tela para "Reposição do endereço"**, listar na própria tela de Endereços (filtro "reposição pendente" + ação), um
    pendente por **produto + endereço** (hoje por produto), gravar quem pediu e quem finalizou. A tela
    `link_product_req` some (vira filtro/janela).
13. **Separação no aplicativo.** **Escolher o endereço do produto no setor de estoque da separação** (área do setor),
    só ativo e da filial do pedido; com vários endereços, o de menor nome natural e mostrar "+N". Leitor de QR passa a
    buscar pelo **código exato** (`/enderecamento/:codigo` ou `?codigo_qr=`), não por `texto` LIKE.
14. **Etiquetas de endereço.** **Nova origem "Endereço" no configurador de etiquetas** (`services/etiquetas`), com
    variáveis nome, área, setor, setor de estoque, filial, seta (desenho da seta) e QR Code com o código do endereço;
    impressão dos selecionados ou filtrados (permissão 1039.05). Relatório PDF/XLSX/CSV padrão nas três listagens.
15. **Script de banco** `api/scripts_banco/script_enderecamento.sql` (+ versão em `versao_script_sax`): criar as cinco
    tabelas `IF NOT EXISTS` (bases sem o recurso), índices em `enderecamento_area(filial_id, setor_id)`,
    `enderecamento_setor(area_id, filial_id)`, índice único do vínculo, `qtd_*` decimal, colunas de usuário em
    reposição, `ativo` do setor com padrão 'S', órfãos → `NULL` (colunas passam a aceitar nulo). **Retirar o
    `sync({ alter: true })`** do model. Impacto no desktop: nenhum (não usa essas tabelas).
16. **Parâmetros.** Nenhum parâmetro do desktop se aplica. **Não criar parâmetro agora**; "Exigir quantidade mínima e
    máxima" continua por área. (Pergunta 3 abaixo.)
17. **Auditoria e histórico.** `auditoria.registrar` nas três tabelas e no vínculo; seção "Histórico de alterações"
    nos formulários; tabelas em `UserLog::CADASTROS`. **Sim.**
18. **Celular e aplicativo.** Telas web no padrão (duas colunas nos filtros, grid responsiva). No aplicativo:
    conferir as permissões 1039–1041, usar `total` e as validações (422/409) da API. **Sim**, numa etapa própria.
19. **Wiki.** Posts `saxweb-enderecos`, `saxweb-areas-de-enderecamento`, `saxweb-setores-de-enderecamento` e
    `saxapp-enderecamento` (aplicativo), prints com dados do demo (`gerar_dados.js` ganha áreas, setores, endereços,
    vínculos e uma reposição). **Sim.**

## 6. Etapas

1. **Banco e API base**: script (decisão 15), permissões 1039–1041 (banco, XML/TRV do desktop, registro), validação
   422, filiais, unicidade, 409, auditoria, `total` nas listas, catálogos de colunas e filtros, exportação,
   correção em `setor.js`. Testes em `api/test/`.
2. **Telas web no padrão**: Áreas e Setores (listagem + formulário único + histórico), depois Endereços com prévia,
   Mais ações e "Produtos neste endereço"; reposição; `tests/telas/rotas.js`.
3. **LOCAL_PRODUTO e separação**: histórico, regra do setor, endereço por setor/filial na separação, QR por código.
4. **Etiquetas de endereço** no configurador.
5. **Aplicativo**: permissões, respostas novas, QR, reposição.
6. **Wiki, demo e artefato**.

## 7. Perguntas em aberto

1. Qual cliente usa hoje o endereçamento do SAX Web (para medir dados reais antes do script)? A engepad e o demo
   estão vazios.
2. Algum cliente usa o WMS do desktop (`ATIVAR_RECURSOS_WMS = 'S'`)? Se sim, ele deveria migrar para o modelo do
   SAX Web ou o SAX Web deveria ler o WMS?
3. Precisa de parâmetro "Endereço obrigatório para separar" ou "Ordenar separação por endereço" por empresa?
4. Um produto pode ter mais de um endereço no mesmo setor de estoque (picking + pulmão)? Hoje pode; a separação
   precisa saber qual mostrar.
5. "Seta" é só para a etiqueta (direção na prateleira)? Confirmar para o desenho da etiqueta.
6. A reposição deve gerar transferência entre setores (053) ou é só um aviso para o repositor?
7. Permissão: três códigos (1039–1041) ou um só?

## 8. Respostas do usuário (20/11/2026)
1. Cliente que usa: **Grupar** (base `dp_` no 241).
2. Ninguém usa o WMS do desktop (fica só no desktop).
3. Sem "endereço obrigatório"; a separação continua ordenada pelo endereço (recomendado).
4. Um produto pode ter vários endereços no mesmo setor de estoque; marcar um **endereço principal**, que é o mostrado
   na separação (sem principal, o primeiro pelo nome) (recomendado).
5. A seta serve só para a etiqueta.
6. A reposição é só um aviso (não gera transferência).

## 9. Medição na base dp_ (Grupar, 241, só SELECT, 20/11/2026)
| Item | Número |
|---|---|
| Endereços / áreas / setores de endereçamento | 690 (todos ativos) / 4 / 2 |
| Vínculos produto × endereço / reposições | 7.927 / 12 (todas finalizadas) |
| Endereços com empresa inexistente (`id_filial = 127`; a área é da empresa 1) | 42 |
| Endereços com setor de endereçamento de outra área | 3 (códigos 7, 183, 426; área 2, setor da área 1) |
| Nomes repetidos na mesma empresa | 2 pares ("D9-2" e "D9-5", empresa 1) |
| Vínculos repetidos / com endereço ou produto órfão | 0 / 0 / 0 |
| Produtos com mais de um endereço no mesmo setor de estoque | 2.544 (até 10 endereços) |
| Endereços com seta | 0 |
| `prod_setor.LOCAL_PRODUTO` preenchido | 10.763 de 96.203 linhas |

Consequências para o script e as regras:
- A empresa do endereço passa a vir da área: os 42 com 127 passam a 1 (correção pela regra da decisão 3, com backup).
- Os 3 endereços com setor de outra área: o setor fica NULL (órfão de vínculo) e aparecem no relatório do script.
- Nomes repetidos: a chave única só é criada sem repetidos; com os 2 pares, o script lista e não cria; a API recusa
  repetidos novos sem diferenciar maiúsculas.
- Endereço principal (resposta 4) e a decisão 11 (`LOCAL_PRODUTO`) precisam considerar os 10.763 locais já digitados.
